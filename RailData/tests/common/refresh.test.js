"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {mkdtempSync,unlinkSync,rmdirSync}=require("node:fs");
const {join}=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {manager,nextDate,today}=require("../../src/refresh");
const createServer=require("../../src/server");

test("refresh follows IST days and calendar month ends",()=>{
    assert.equal(today(Date.parse("2026-12-31T18:30:00Z")),"2027-01-01");
    assert.equal(nextDate("exceptions","2026-12-31"),"2027-01-01");
    assert.equal(nextDate("trains","2026-12-29"),"2027-01-29");
    assert.equal(nextDate("trains","2027-01-31"),"2027-02-28");
    assert.equal(nextDate("amenities","2028-01-31"),"2028-02-29");
});

test("refresh claims jobs once across clients, persists dates and lists only saved dates",async t=>{
    const dir=mkdtempSync(join(require("node:os").tmpdir(),"rail-refresh-"));
    const file=join(dir,"ntes-exceptions.sqlite");
    const db=new DatabaseSync(file);
    db.exec("CREATE TABLE normalized_status(start_date TEXT); CREATE VIEW published_exception_dates AS SELECT DISTINCT start_date FROM normalized_status; INSERT INTO normalized_status VALUES ('2026-12-16'),('2026-12-16'),('2026-12-18')");
    db.close();
    let date="2026-12-16";
    const calls=[];
    const tasks=Object.fromEntries(["exceptions","trains","amenities"].map(name=>[name,async()=>calls.push(name)]));
    const m=manager(dir,tasks,()=>date);
    const server=createServer({databaseFile:":memory:",refreshManager:m});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>{
        server.close();
        m.close();
        unlinkSync(file);
        unlinkSync(join(dir,"sync-history.sqlite"));
        rmdirSync(dir);
    });
    const url="http://127.0.0.1:"+server.address().port+"/sync/";
    const post=()=>fetch(url+"refresh",{method:"POST",headers:{"X-RailData-Refresh":"1"}});
    assert.equal((await fetch(url+"refresh",{method:"POST"})).status,403);
    assert.deepEqual((await (await fetch(url+"status")).json()).dates,["2026-12-16","2026-12-18"]);
    await Promise.all([post(),post()]);
    assert.deepEqual(calls,["exceptions","trains","amenities"]);
    const other=manager(dir,tasks,()=>date);
    assert.equal(other.run("exceptions"),null);
    other.close();
    await post();
    assert.equal(calls.length,3);
    assert.ok(m.snapshot().jobs.every(job=>job.last==="2026-12-16"));
    date="2026-12-17";
    await post();
    assert.deepEqual(calls.slice(3),["exceptions"]);
    assert.deepEqual(m.snapshot().jobs.map(job=>job.last),["2026-12-17","2026-12-16","2026-12-16"]);
    date="2026-12-23";
    await post();
    assert.deepEqual(calls.slice(4),["exceptions"]);
    date="2027-01-16";
    await post();
    assert.deepEqual(calls.slice(5),["exceptions","trains","amenities"]);
});

test("closing a manager lets an active job persist its final status", async t => {
    const dir = mkdtempSync(join(require("node:os").tmpdir(), "rail-close-"));
    t.after(() => {
        unlinkSync(join(dir, "sync-history.sqlite"));
        rmdirSync(dir);
    });
    const tasks = { trains: async progress => progress(1, 1) };
    const store = manager(dir, tasks);
    const work = store.run("trains");
    store.close();
    await work;
    const reopened = manager(dir, tasks);
    try {
        const [job] = reopened.snapshot().jobs;
        assert.equal(job.state, "done");
        assert.equal(job.progress.done, 1);
    } finally {
        reopened.close();
    }
});

test("automatic sync reclaims interrupted runs before their next scheduled date", async t => {
    const dir = mkdtempSync(join(require("node:os").tmpdir(), "rail-interrupted-"));
    const calls = [];
    const names = ["trains", "amenities", "schedules", "erail", "timetable", "exceptions"];
    const tasks = Object.fromEntries(names.map(name => [name, async (_progress, day) => {
        calls.push([name, day]);
    }]));
    const store = manager(dir, tasks, () => "2026-12-17");
    t.after(() => {
        store.close();
        unlinkSync(join(dir, "sync-history.sqlite"));
        rmdirSync(dir);
    });
    t.mock.method(process, "kill", () => {
        throw Object.assign(new Error("Previous process exited"), { code: "ESRCH" });
    });
    const db = new DatabaseSync(join(dir, "sync-history.sqlite"));
    db.exec(`UPDATE runs SET day='2026-12-16', state='running', pid=123 WHERE name!='exceptions';
        UPDATE runs SET day='2026-12-17', state='running', pid=123 WHERE name='exceptions'`);
    db.close();

    for (const name of names.slice(0, -1)) await store.autoSchedule(name);
    assert.equal(store.autoSchedule("exceptions"), null);
    await store.recover();
    assert.deepEqual(calls, [
        ["trains", "2026-12-16"], ["amenities", "2026-12-16"],
        ["schedules", "2026-12-16"], ["erail", "2026-12-16"],
        ["timetable", "2026-12-17"], ["exceptions", "2026-12-17"],
    ]);
    for (const name of names) assert.equal(store.autoSchedule(name), null);
});

test("exception recovery waits, respects ownership and stops after two retries",async t=>{
    const dir=mkdtempSync(join(require("node:os").tmpdir(),"rail-retry-"));
    const file=join(dir,"ntes-exceptions.sqlite");
    const db=new DatabaseSync(file);
    db.exec("CREATE TABLE scan(start_date TEXT,state TEXT); INSERT INTO scan VALUES ('2026-12-16','done'),('2026-12-16','failed'),('2026-12-16','pending')");
    db.close();
    let now=1000,calls=0;
    const create=()=>manager(dir,{exceptions:async()=>{calls++;return {failed:1};}},()=>"2026-12-17",()=>now);
    const m=create(),other=create();
    t.after(()=>{
        m.close();
        other.close();
        unlinkSync(file);
        unlinkSync(join(dir,"sync-history.sqlite"));
        rmdirSync(dir);
    });
    assert.deepEqual(m.snapshot().jobs[0].progress,{done:1,total:3,pending:1,failed:1,percent:33.33});
    await m.run("exceptions");
    assert.equal(m.recover(),null);
    now+=59999;
    assert.equal(other.recover(),null);
    now++;
    const retry=m.recover();
    assert.ok(retry);
    assert.equal(other.recover(),null);
    await retry;
    assert.equal(m.recover(),null);
    now+=300000;
    await other.recover();
    assert.equal(m.recover(),null);
    assert.equal(m.run("exceptions"),null);
    assert.equal(calls,3);
});

test("train ETA includes failed attempts and is available across managers",async t=>{
    const dir=mkdtempSync(join(require("node:os").tmpdir(),"rail-rate-"));
    let now=Date.parse("2026-12-16T10:00:00Z");
    let finish;
    const tasks={trains:progress=>new Promise(resolve=>{
        progress(18,100,2);
        finish=resolve;
    })};
    const open=()=>manager(dir,tasks,()=>today(now),()=>now);
    const runner=open();
    const work=runner.run("trains");
    await Promise.resolve();
    now+=10000;
    const reader=open();
    t.after(async()=>{
        finish();
        await work;
        runner.close();
        reader.close();
        unlinkSync(join(dir,"sync-history.sqlite"));
        rmdirSync(dir);
    });
    const [job]=reader.snapshot().jobs;
    assert.equal(job.progress.perSecond,2);
    assert.equal(job.progress.etaSeconds,40);
    assert.equal(job.next,"2027-01-16");
});
