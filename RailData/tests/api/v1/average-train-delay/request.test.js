"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {mkdtempSync,rmSync,existsSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const history=require("../../../../src/api/v1/train-history/request");
const average=require("../../../../src/api/v1/average-train-delay/request");
const createServer=require("../../../../src/server");

function database(t) {
    const dir=mkdtempSync(join(tmpdir(),"delay-test-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return join(dir,"history.sqlite");
}

async function save(databaseFile,date,stops,trainNo="01234") {
    await history(trainNo,{databaseFile,date,now:Date.parse("2025-03-05"),fetchRun:()=>({
        trainNo,trainName:"Express",journeyDate:date,
        stations:stops.map(([stationCode,arrivalDelay,departureDelay])=>({stationCode,arrivalDelay,departureDelay}))
    })});
}

test("signed means use observed stops, with a separate final arrival per run",async t=>{
    const databaseFile=database(t);
    await save(databaseFile,"2025-03-01",[["A",null,0],["B",10,null],["C",-4,null]]);
    await save(databaseFile,"2025-03-04",[["A",null,8],["C",2,null]]);
    await save(databaseFile,"2025-03-04",[["A",null,90],["C",75,null]],"98765");
    const {data}=average("01234",{databaseFile});
    assert.equal(data.journeyCount,2);
    assert.equal(data.firstDate,"2025-03-01");
    assert.equal(data.lastDate,"2025-03-04");
    assert.deepEqual(data.arrival,{averageMinutes:2.67,observations:3});
    assert.deepEqual(data.departure,{averageMinutes:4,observations:2});
    assert.deepEqual(data.destination,{averageMinutes:-1,observations:2});
    assert.deepEqual(data.stations.map(s=>s.stationCode),["A","C","B"]);
    assert.deepEqual(data.stations[0].arrival,{averageMinutes:null,observations:0});
    assert.deepEqual(data.stations[2].arrival,{averageMinutes:10,observations:1});
});

test("missing history creates no database",t=>{
    const databaseFile=database(t);
    assert.throws(()=>average("12345",{databaseFile}),{code:"NOT_FOUND"});
    assert.equal(existsSync(databaseFile),false);
});

test("HTTP serves saved data only and rejects unsupported requests",async t=>{
    const databaseFile=database(t);
    await save(databaseFile,"2025-03-03",[["A",null,0],["B","bad",null]]);
    const server=createServer({databaseFile});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>server.close());
    const get=path=>fetch("http://127.0.0.1:"+server.address().port+"/api/v1/average-train-delay/"+path);
    const res=await get("01234");
    assert.equal(res.status,200);
    assert.equal(res.headers.get("x-api-usage"),"1");
    assert.deepEqual((await res.json()).data.destination,{averageMinutes:null,observations:0});
    for (const [path,status] of [["00000",400],["abcd",400],["99999",404],["01234?date=2025-03-03",400],["request/NTES/01234",404]]) {
        const error=await get(path);
        assert.equal(error.status,status,path);
        assert.notEqual(error.headers.get("x-api-usage"),"1");
    }
});
