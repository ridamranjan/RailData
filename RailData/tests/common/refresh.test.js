"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {mkdtempSync,unlinkSync,rmdirSync}=require("node:fs");
const {join}=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {manager,nextDate,today}=require("../../src/refresh");
const createServer=require("../../src/server");

test("refresh follows IST days, weeks and calendar month ends",()=>{
    assert.equal(today(Date.parse("2026-12-31T18:30:00Z")),"2027-01-01");
    assert.equal(nextDate("exceptions","2026-12-31"),"2027-01-01");
    assert.equal(nextDate("trains","2026-12-29"),"2027-01-05");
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
    assert.deepEqual(calls.slice(4),["exceptions","trains"]);
});
