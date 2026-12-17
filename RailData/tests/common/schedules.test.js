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
    const options={databaseFile,loadDirectory:async()=>new Set(),sleep:async ms=>waits.push(ms),fetchSchedule:async (n,p)=>{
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

test("unavailable schedules keep workers, count toward speed and resume on the same day",async t=>{
    const {databaseFile}=setup(t);
    for (let i=0;i<12;i++) save(databaseFile,"RailYatri",["SL"],String(10000+i));
    const {ApiError}=require("../../src/common/error");
    const calls=[],sessions=new Set(),snapshots=[];
    let clock=Date.now();
    const options={databaseFile,loadDirectory:async()=>new Set(),now:()=>clock,sleep:async ms=>{clock+=ms;},fetchSchedule:async(n,p,{session})=>{
        if (p!=="NTES") return;
        sessions.add(session);
        calls.push(n);
        throw new ApiError("TRAIN_NOT_FOUND");
    }};
    await sync("schedules",(_d,_t,_f,providers)=>snapshots.push(providers[0]),today(),options);
    const last=snapshots.at(-1);
    assert.equal(last.unavailable,12);
    assert.equal(last.failed,0);
    assert.equal(last.retries,0);
    assert.equal(last.processed,12);
    assert.equal(last.successful,0);
    assert.equal(sessions.size,2);
    assert.ok(snapshots.some(p=>p.unavailable===10 && p.workers===2 && p.perSecond>0 && p.etaSeconds>0));
    await sync("schedules",()=>{},today(),options);
    assert.equal(calls.length,12);
    await sync("schedules",()=>{},"2099-01-01",options);
    assert.equal(calls.length,24);
});

test("only transient failures queue for retry, and ETA includes queued work",async t=>{
    const {databaseFile}=setup(t);
    for (const n of ["12345","12346","12347"]) save(databaseFile,"NTES",["SL"],n);
    const calls=[],snapshots=[];
    let clock=Date.now();
    await sync("erail",(_d,_t,_f,providers)=>snapshots.push(providers[0]),today(),{
        databaseFile,now:()=>clock,sleep:async()=>{},fetchSchedule:async n=>{
            clock+=1000;
            calls.push(n);
            if (n==="12345") throw new HttpError(new Response(null,{status:400}));
            if (n==="12346") throw new DOMException("timeout","TimeoutError");
            if (n==="12347" && calls.length===3) throw new HttpError(new Response(null,{status:503}));
        }
    });
    assert.deepEqual(calls,["12345","12346","12347","12346","12347"]);
    assert.ok(snapshots.some(p=>p.processed===3 && p.pendingRetry===2 && p.etaSeconds===2 && p.perSecond===1));
    const last=snapshots.at(-1);
    assert.equal(last.pendingRetry,0);
    assert.equal(last.failed,2);
    assert.equal(last.successful,1);
    assert.equal(last.completed,3);
    assert.equal(last.etaSeconds,0);
});

test("NTES reuses only worker cookies and renews form tokens",async t=>{
    const lookup=require("../../src/common/provider/NTES/request");
    let starts=0,tokens=0;
    t.mock.method(global,"fetch",async(url,opts)=>{
        if (url.endsWith("/")) {
            starts++;
            return new Response("",{headers:{"set-cookie":"session=test; Path=/"}});
        }
        assert.equal(opts.headers.cookie,"session=test");
        if (url.includes("GetCSRFToken")) return Response.json(["test",String(++tokens)]);
        assert.equal(opts.body.get("test"),String(tokens));
        return new Response(tokens<3 ? "<h4>Invalid input !!!</h4>" : "<h4>Unexpected page</h4>");
    });
    const session=new Map();
    for (const code of ["TRAIN_NOT_FOUND","TRAIN_NOT_FOUND","SERVICE_UNAVAILABLE"])
        await assert.rejects(lookup("06018",{session}),{code});
    assert.equal(starts,1);
    assert.equal(tokens,3);
    assert.equal(session.size,0);
});

test("weekly NTES filter preserves fresh schedules, leading zeros, prior checkpoints and other providers",async t=>{
    const {databaseFile}=setup(t);
    for (const n of ["01001","01002","01003","01004"]) save(databaseFile,"RailYatri",["SL"],n);
    save(databaseFile,"NTES",["2A"],"01001");
    save(databaseFile,"NTES",["CC"],"01003");
    const store=new DatabaseSync(databaseFile);
    store.exec("UPDATE provider_schedules SET fetched_at='2000-01-01' WHERE provider='NTES' AND train_no='01003'");
    store.close();
    const calls=[];
    let loads=0,last;
    const options={databaseFile,sleep:async()=>{},loadDirectory:async()=>{
        loads++;
        return new Set(loads===1?["01002","01004"]:["01002","01003","01004"]);
    },fetchSchedule:async(n,p)=>{
        calls.push(p+n);
        if (p==="NTES") {
            assert.ok(loads>0);
            if (n==="01004") throw new HttpError(new Response(null,{status:404}));
        }
        save(databaseFile,p,["SL"],n);
    }};
    const progress=(_d,_t,_f,providers)=>last=providers[0];
    await sync("schedules",progress,today(),options);
    assert.equal(loads,1);
    assert.equal(last.directorySkipped,1);
    assert.equal(last.unavailable,2);
    assert.equal(last.reused,1);
    assert.equal(last.successful,1);
    assert.equal(last.completed,4);
    assert.equal(last.processed,2);
    assert.deepEqual(calls.filter(c=>c.startsWith("NTES")),["NTES01002","NTES01004"]);
    assert.ok(calls.includes("ConfirmTKT01003"));
    assert.ok(index.read("01003",databaseFile).data.trainInfo.classes.includes("CC"));
    calls.length=0;
    await sync("schedules",progress,today(),options);
    assert.equal(loads,2);
    assert.deepEqual(calls,["NTES01003"]);
    assert.equal(last.directorySkipped,0);
    assert.equal(last.unavailable,1);
    await sync("erail",()=>{},today(),options);
    assert.equal(loads,2);
});

test("invalid or incomplete national lists fall back to individual NTES lookups",async t=>{
    const {parse}=require("../../src/common/provider/NTES/directory");
    assert.equal(parse('var arrTrainList = ["00123- Example"];').get("00123"),"Example");
    assert.throws(()=>parse('var arrTrainList = ["00123- Example"'));
    assert.throws(()=>parse('var arrTrainList = ["bad entry"];'));
    assert.throws(()=>parse('var arrTrainList = ["00123- Example"]; alert(1)'));
    const {databaseFile}=setup(t);
    save(databaseFile,"ConfirmTKT",["SL"]);
    t.mock.method(global,"fetch",async()=>new Response('var arrTrainList = ["00123- Example"];'));
    const calls=[];
    let last;
    await sync("schedules",(_d,_t,_f,providers)=>last=providers[0],today(),{
        databaseFile,sleep:async()=>{},fetchSchedule:async(n,p)=>calls.push(p+n)
    });
    assert.ok(calls.includes("NTES12345"));
    assert.equal(last.directoryStatus,"fallback");
    assert.equal(last.directorySkipped,0);
});
