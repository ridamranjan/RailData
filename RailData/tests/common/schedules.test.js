"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {join}=require("node:path");
const {tmpdir}=require("node:os");
const {mkdtempSync,rmSync}=require("node:fs");
const {DatabaseSync}=require("node:sqlite");
const db=require("../../src/common/trains/database");
const index=require("../../src/common/trains/consensus");
const {sync}=require("../../src/sync-schedules");
const {manager,today,nextDate}=require("../../src/refresh");
const {HttpError}=require("../../src/common/error");
const normalize=require("../../src/api/v1/train-information/normalize");
const request=require("../../src/api/v1/train-information/request");
const between=require("../../src/api/v1/trains-between-stations/request");

function setup(t) {
    const dir=mkdtempSync(join(tmpdir(),"rail-consensus-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return {dir,databaseFile:join(dir,"train-information.sqlite")};
}
function save(file,provider,classes,number="12345") {
    const raw={trainNumber:number,trainName:"Night Express",trainType:"SUPERFAST",
        reservedClasses:classes,runningDays:"DAILY",stops:[
            {name:"Start",code:"AAA",day:1,distanceKm:0,departure:"22:00"},
            {name:"Finish",code:"BBB",day:2,distanceKm:150,arrival:"01:00"}
        ]};
    db.save(provider,normalize(raw),file,raw);
}

test("saved consensus, journey search and timetable use compatible classes beyond live expiry",t=>{
    const {databaseFile:file}=setup(t);
    save(file,"NTES",["SL","GEN"]);
    save(file,"RailYatri",["3A","SL"]);
    save(file,"eRail",[]);
    save(file,"eRail",[]);
    const raw=new DatabaseSync(file);
    raw.exec("UPDATE train_information SET fetched_at='2000-01-01T00:00:00.000Z'");
    raw.close();
    assert.equal(db.read("NTES","12345",file),null);
    assert.equal(index.rebuild(file),1);
    const classes=["SL","GEN","3A"];
    const comparison=request.readComparison("12345",{databaseFile:file});
    assert.equal(comparison.comparison.selected.trainInfo.classes.GEN,"NTES");
    assert.deepEqual(comparison.data.trainInfo.classes,classes);
    assert.deepEqual(request.readStored("12345",{provider:"Consensus",databaseFile:file}).data.trainInfo.classes,classes);
    assert.deepEqual(between("AAA","BBB",{databaseFile:file}).data.trains[0].classes,classes);
    const train={trainNo:"12345",source:"AAA",destination:"BBB",departure:"22:00"};
    index.supplementBoard({data:{station:"AAA",trains:[train]}},file);
    assert.equal(train.classes,"SL,GEN,3A");
    save(file,"NTES",["SL","2A"]);
    const history=new DatabaseSync(index.filename(file),{readOnly:true});
    try {
        assert.deepEqual(history.prepare("SELECT provider FROM history ORDER BY id").all().map(r=>r.provider),
            ["Consensus","NTES","Consensus"]);
        assert.equal(history.prepare("SELECT count(*) n FROM stops").get().n,2);
    } finally { history.close(); }
});

test("weekly provider queues resume per train, back off, retry and retain previous routes",async t=>{
    const {databaseFile}=setup(t);
    save(databaseFile,"NTES",["SL"]);
    save(databaseFile,"RailYatri",["2A"]);
    const dbFile=new DatabaseSync(databaseFile);
    dbFile.exec("UPDATE provider_schedules SET fetched_at='2000-01-01T00:00:00.000Z' WHERE provider='RailYatri'");
    dbFile.close();
    const calls=[],waits=[];
    let last;
    const options={databaseFile,sleep:async ms=>waits.push(ms),fetchSchedule:async (n,p)=>{
        calls.push(p);
        if (p==="RailYatri" || calls.filter(v=>v===p).length===1)
            throw new HttpError(new Response("",{status:429,headers:{"Retry-After":"40"}}));
        save(databaseFile,p,["3A"],n);
    }};
    const result=await sync("schedules",(...args)=>last=args,today(),options);
    assert.deepEqual(result,{total:3,done:2,failed:1});
    assert.equal(last[3][0].reused,1);
    assert.ok(waits.includes(40000));
    assert.deepEqual(calls.sort(),["ConfirmTKT","ConfirmTKT","RailYatri","RailYatri"]);
    assert.deepEqual(index.read("12345",databaseFile).data.trainInfo.classes,["SL","2A","3A"]);
    calls.length=0;
    await sync("schedules",()=>{},today(),options);
    assert.deepEqual(calls,["RailYatri","RailYatri"]);
});

test("monthly eRail queue adapts independently and never requests IndianRailways",async t=>{
    const {databaseFile}=setup(t);
    db.importDirectory(Array.from({length:26},(_,i)=>(10000+i)+" - EXPRESS"),databaseFile);
    const workers=[];
    const result=await sync("erail",(_d,_t,_f,[p])=>workers.push(p.workers),today(),{
        databaseFile,sleep:async()=>{},fetchSchedule:async(n,p)=>{assert.equal(p,"eRail");save(databaseFile,p,["SL"],n);}
    });
    assert.equal(result.done,26);
    assert.equal(Math.max(...workers),3);
});

test("schedule deadlines, cross-process progress and interrupted run recovery",async t=>{
    const dir=mkdtempSync(join(tmpdir(),"rail-deadlines-"));
    let day="2027-01-30";
    const tasks={schedules:async progress=>{
        progress(1,2,0,[{provider:"NTES",done:1,total:2,workers:2,perSecond:1,etaSeconds:1}]);
        const job=reader.snapshot().jobs[0];
        assert.equal(job.progress.etaSeconds,1);
        assert.equal(job.providers[0].provider,"NTES");
        assert.equal(reader.run("schedules"),null);
        progress(2,2,0);
    }};
    const runner=manager(dir,tasks,()=>day),reader=manager(dir,tasks,()=>day);
    t.after(()=>{runner.close();reader.close();rmSync(dir,{recursive:true,force:true});});
    assert.equal(runner.autoSchedule("schedules"),null);
    day="2027-01-31";
    await runner.autoSchedule("schedules");
    assert.equal(reader.snapshot().jobs[0].next,"2027-02-07");
    assert.equal(nextDate("erail",day),"2027-02-28");
    assert.equal(reader.run("schedules"),null);
    const history=new DatabaseSync(join(dir,"sync-history.sqlite"));
    history.exec("UPDATE runs SET state='running',pid=2147483646");
    history.close();
    day="2027-02-01";
    assert.equal(reader.snapshot().jobs[0].due,true);
    await runner.autoSchedule("schedules");
    assert.equal(reader.snapshot().jobs[0].last,"2027-01-31");
});
