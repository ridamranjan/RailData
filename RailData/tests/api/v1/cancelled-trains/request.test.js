"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const fs=require("node:fs");
const path=require("node:path");
const {sync}=require("../../../../src/sync/exceptions");
const createServer=require("../../../../src/server");

test("empty observations count as checked and overlapping failures count only once",async t=>{
    const databaseFile=require("../../../../test-support/database")(t);
    const report=require("../../../../src/api/v1/cancelled-trains/request");
    const db=new DatabaseSync(databaseFile);
    const dates=["2026-12-16","2026-12-17","2026-12-18"];
    try {
        await sync(db,new Map([["00123","First"],["00456","Second"]]),{
            dates,check:async no=>dates.map(date=>({date,status:no==="00123"?"scheduled":"cancelled"}))
        });
        const failed=db.prepare("INSERT INTO scan(start_date,train_no,state,attempts) VALUES(?,?,'failed',3)");
        failed.run(dates[1],"00123");
        failed.run(dates[1],"00789");
        failed.run(dates[2],"00789");
        const result=report({databaseFile,date:dates[2]});
        assert.equal(result.scan.checked,2);
        assert.equal(result.scan.totalCandidates,3);
        assert.equal(result.scan.failed,1);
        assert.equal(result.scan.complete,false);
        assert.equal(result.summary.total,1);
        assert.equal(result.data.fullyCancelledTrains[0].trainNo,"00456");
    } finally { db.close(); }
});

test("overlapping scans keep original events, HTTP reads saved dates only",async t=>{
    const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"rail-status-"));
    const databaseFile=path.join(dir,"test.sqlite");
    const db=new DatabaseSync(databaseFile);
    const server=createServer({databaseFile});
    t.after(()=>{
        server.close();
        db.close();
        fs.unlinkSync(databaseFile);
        fs.rmdirSync(dir);
    });
    const dates=["2026-12-30","2026-12-31","2027-01-01"];
    const trains=new Map([["00123","Special"]]);
    const message="Train is Rescheduled, Now it will start from Train Source: X(XX) at 01:00 01-Jan (02:00 hrs. late)] [Train is Diverted between: X(XX) to Y(YY)";
    await sync(db,trains,{dates,check:async()=>dates.map(date=>({date,status:"diverted",message}))});
    const next=[...dates.slice(1),"2027-01-02"];
    await sync(db,trains,{dates:next,check:async()=>next.map(date=>({date,status:"cancelled"}))});
    assert.equal(db.prepare("SELECT count(*) n FROM normalized_status").get().n,4);
    assert.equal(db.prepare("SELECT count(*) n FROM train_status WHERE status='diverted'").get().n,3);
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const client=fetch;
    t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider request"));
    const get=date=>client("http://127.0.0.1:"+server.address().port+"/api/v1/cancelled-trains?date="+date);
    const result=await (await get(dates[1])).json();
    assert.equal(result.summary.total,1);
    assert.equal(result.data.divertedTrains[0].diversion.to.code,"YY");
    assert.equal(result.data.rescheduledTrains[0].originalStart,"31-Dec-2026 23:00");
    assert.equal(result.data.rescheduledTrains[0].rescheduleMins,120);
    assert.equal(result.scan.complete,true);
    for (const section of [result.summary,result.scan]) {
        assert.ok(!("unknownSchedules" in section));
        assert.ok(!("skippedUnknownSchedules" in section));
    }
    const full=(await (await get(next[2])).json()).data.fullyCancelledTrains[0];
    assert.equal(full.cancelledSegment,"Full");
    for (const key of ["trainType","sourceUpdatedAt","reason"]) assert.ok(!(key in full));
    const cancelledSegment={from:{code:"AA"},to:{code:"BB"}};
    const partial={status:"partially_cancelled",cancelledSegment,reason:"Track work",trainType:"EXP",sourceUpdatedAt:"01-Jan-2027 10:00"};
    db.prepare("UPDATE normalized_status SET payload=? WHERE start_date=?").run(JSON.stringify([partial]),next[2]);
    assert.deepEqual((await (await get(next[2])).json()).data.partiallyCancelledTrains[0],partial);
    assert.equal((await get("2027-02-29")).status,400);
    assert.equal((await get("2027-02-28")).status,404);
});
