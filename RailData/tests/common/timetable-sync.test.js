"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {mkdtempSync,rmSync}=require("node:fs");
const {join}=require("node:path");
const {tmpdir}=require("node:os");
const {manager,today}=require("../../src/refresh");
const {sync}=require("../../src/sync/timetable");
const {ApiError}=require("../../src/common/error");

function temporary(t) {
    const dir=mkdtempSync(join(tmpdir(),"rail-boards-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return dir;
}

test("timetable sync becomes due at IST midnight across processes even after a 23:59 start",async t=>{
    const dir=temporary(t);
    let now=Date.parse("2026-12-17T18:29:00Z");
    const days=[];
    const open=()=>manager(dir,{timetable:(progress,date)=>{
        days.push(date);
        progress(3,3);
    }},()=>today(now),()=>now);
    const first=open(), second=open();
    try {
        const work=first.run("timetable");
        assert.equal(second.run("timetable"),null);
        await work;
        assert.equal(second.snapshot().jobs[0].progress.percent,100);
        assert.equal(second.snapshot().jobs[0].nextAt,Date.parse("2026-12-17T18:30:00Z"));
        now+=59999;
        assert.equal(second.run("timetable"),null);
        now++;
        assert.equal(second.snapshot().jobs[0].due,true);
        await second.run("timetable");
        assert.equal(first.run("timetable"),null);
        assert.equal(first.snapshot().jobs[0].nextAt,Date.parse("2026-12-18T18:30:00Z"));
        assert.deepEqual(days,["2026-12-17","2026-12-18"]);
    } finally { first.close(); second.close(); }
});

test("timetable sync visits distinct station codes and retries only transient failures",async t=>{
    const directoryFile=join(temporary(t),"directory.sqlite");
    const db=new DatabaseSync(directoryFile);
    db.exec("CREATE TABLE station_directory(code TEXT); INSERT INTO station_directory VALUES ('ST'),('st'),('NDLS'),('BBS'),('')");
    db.close();
    const calls=[],reports=[];
    const result=await sync((...args)=>reports.push(args),"2026-12-17",{
        directoryFile,delay:async()=>{},provider:"NTES",
        lookup:async(code,{provider,date})=>{
            assert.equal(provider,"NTES");
            assert.equal(date,"2026-12-17");
            calls.push(code);
            if (code==="BBS") throw new ApiError("STATION_NOT_FOUND");
            if (code==="ST" && calls.filter(c=>c===code).length===1) throw new ApiError("SERVICE_UNAVAILABLE");
        }
    });
    assert.deepEqual(calls.sort(),["BBS","NDLS","ST","ST"]);
    assert.deepEqual(result,{done:2,total:3,failed:1});
    assert.deepEqual(reports.at(-1),[2,3,1]);
});

test("RailTribe timetable sync uses the dated provider and paces station requests",async t=>{
    const directoryFile=join(temporary(t),"directory.sqlite");
    const db=new DatabaseSync(directoryFile);
    db.exec("CREATE TABLE station_directory(code TEXT); INSERT INTO station_directory VALUES ('ST'),('NDLS')");
    db.close();
    const activity=[];
    const result=await sync(undefined,"2026-12-19",{
        directoryFile,provider:"RailTribe",
        lookup:async (station,{provider,date})=>activity.push([station,provider,date]),
        delay:async milliseconds=>activity.push(milliseconds)
    });
    assert.deepEqual(activity,[["NDLS","RailTribe","2026-12-19"],500,["ST","RailTribe","2026-12-19"]]);
    assert.deepEqual(result,{done:2,total:2,failed:0});
});
