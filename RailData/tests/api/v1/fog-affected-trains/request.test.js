"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {mkdtempSync,rmSync}=require("node:fs");
const {join}=require("node:path");
const {tmpdir}=require("node:os");
const {sync}=require("../../../../src/sync-exceptions");
const createServer=require("../../../../src/server");

test("fog reports require published data and distinguish winter restrictions from explicit causes",async t=>{
    const dir=mkdtempSync(join(tmpdir(),"rail-fog-"));
    const databaseFile=join(dir,"test.sqlite");
    const db=new DatabaseSync(databaseFile);
    const server=createServer({databaseFile});
    t.after(()=>{
        server.close();
        db.close();
        rmSync(dir,{recursive:true,force:true});
    });
    const dates=["2026-12-17","2026-12-18","2026-12-19"];
    const trains=new Map([["11123","Winter"],["00987","Delayed"],["00123","Other"],["14004","Alternative cause"]]);
    await sync(db,trains,{dates,check:async no=>dates.map(date=>({
        date,status:no==="00987"?"rescheduled":"cancelled",
        message:no==="00987" && date===dates[0] ? "Train is Rescheduled due to dense fog" :
            no==="14004" ? "Train is Cancelled due to maintenance" :
            no==="00987" ? "Train is Rescheduled" : "Train is Cancelled"
    }))});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const get=date=>fetch("http://127.0.0.1:"+server.address().port+"/api/v1/fog-affected-trains?date="+date);
    const response=await get(dates[0]);
    assert.equal(response.status,200);
    assert.equal(response.headers.get("x-api-usage"),"1");
    const {data}=await response.json();
    assert.equal(data.count,2);
    assert.equal(data.coverage,"partial");
    assert.deepEqual(data.trains.map(r=>[r.trainNo,r.disruptions[0].evidence]),[["00987","NTES"],["11123","winter_schedule"]]);
    const friday=await (await get(dates[1])).json();
    assert.deepEqual(friday.data.trains,[]);
    assert.equal(friday.data.scheduleSource,null);
    for (const [date,status] of [["2026-02-30",400],["2026-12-17&date=2026-12-18",400],["2026-12-20",404]]) {
        const error=await get(date);
        assert.equal(error.status,status);
        assert.equal(error.headers.get("x-api-usage"),"0");
    }
});
