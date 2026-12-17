"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {mkdtempSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const createServer=require("../../../../src/server");

test("direct journeys honor stop order, boarding days, latest routes and usage",async t=>{
    const dir=mkdtempSync(join(tmpdir(),"rail-between-"));
    const databaseFile=join(dir,"trains.sqlite");
    const db=new DatabaseSync(databaseFile);
    db.exec("CREATE TABLE provider_schedules(provider TEXT,train_no TEXT,fetched_at TEXT,schedule TEXT,PRIMARY KEY(provider,train_no))");
    const stops=[
        {code:"AAA",day:1,distanceKm:0,departure:"21:30"},
        {code:"BBB",day:1,distanceKm:120,arrival:"23:58",departure:"00:05"},
        {code:"CCC",day:2,distanceKm:180,arrival:"01:00",departure:"01:05"},
        {code:"DDD",day:2,distanceKm:220,arrival:"02:00"}
    ].map(stop=>({...stop,name:stop.code}));
    function add(trainNumber,provider,fetched,route,runningDays="MON") {
        db.prepare("INSERT INTO provider_schedules VALUES(?,?,?,?)").run(provider,trainNumber,fetched,
            JSON.stringify({trainNumber,trainName:"Night Mail",runningDays,stops:route,reservedClasses:["SL"]}));
    }
    add("01234","a","2026-01-01",stops);
    add("01234","b","2026-01-02",stops);
    add("22222","a","2026-01-01",stops);
    add("22222","b","2026-01-02",stops.filter(s=>s.code!=="BBB"));
    add("33333","b","2026-01-02",stops,null);
    db.close();
    const server=createServer({databaseFile});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(async()=>{
        await new Promise(resolve=>server.close(resolve));
        rmSync(dir,{recursive:true,force:true});
    });
    const client=globalThis.fetch;
    t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected provider call"));
    async function get(path,status=200,usage=0) {
        const res=await client("http://127.0.0.1:"+server.address().port+"/api/v1/trains-between-stations/"+path);
        assert.equal(res.status,status,path);
        assert.equal(res.headers.get("X-API-Usage"),String(usage),path);
        return (await res.json()).data;
    }
    const data=await get("bbb/ddd?via=ccc&date=2026-12-15",200,1);
    assert.deepEqual(data,{from:"BBB",to:"DDD",via:"CCC",date:"2026-12-15",count:1,trains:[{
        trainNo:"01234",trainName:"NIGHT MAIL",trainType:null,departure:"00:05",arrival:"02:00",
        arrivalDay:1,travelMinutes:115,distanceKm:100,daysOfRun:"TUE",classes:["SL"]
    }]});
    assert.equal((await get("BBB/DDD",200,1)).count,2);
    assert.equal((await get("AAA/DDD?date=2026-12-14",200,1)).trains[0].arrivalDay,2);
    for (const path of ["DDD/BBB","BBB/DDD?via=AAA","BBB/CCC?via=DDD","BBB/DDD?date=2026-12-14"])
        assert.deepEqual((await get(path)).trains,[]);
    for (const path of ["AAA/AAA","123/BBB","AAA/DDD?via=AAA","AAA/DDD?via=","AAA/DDD?date=2026-02-29","AAA/DDD?via=CCC&via=BBB"])
        await get(path,400);
});
