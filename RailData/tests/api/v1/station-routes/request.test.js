"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {mkdtempSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const db=require("../../../../src/common/trains/database");
const normalize=require("../../../../src/api/v1/train-information/normalize");
const createServer=require("../../../../src/server");

test("groups saved stops, retains repeat visits and filters by boarding day",async t=>{
    const dir=mkdtempSync(join(tmpdir(),"rail-routes-"));
    const databaseFile=join(dir,"train-information.sqlite");
    const server=createServer({databaseFile});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(async()=>{
        await new Promise(resolve=>server.close(resolve));
        rmSync(dir,{recursive:true,force:true});
    });
    const client=globalThis.fetch;
    t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected provider request"));
    async function get(path,status=200,units=0) {
        const response=await client("http://127.0.0.1:"+server.address().port+"/api/v1/station-routes/"+path);
        assert.equal(response.status,status,path);
        assert.equal(response.headers.get("X-API-Usage"),String(units));
        return (await response.json()).data;
    }
    await get("AAA/DDD",503);
    function add(trainNumber,codes,arrival,distanceKm,provider="NTES") {
        const stops=[
            {code:"ORG",day:1,distanceKm:0,departure:"22:00"},
            {code:"AAA",day:1,distanceKm:100,arrival:"23:55",departure:"00:05"},
            ...codes.map((code,i)=>({code,day:2,distanceKm:120+i*10,arrival:"0"+(i+1)+":00",departure:"0"+(i+1)+":05"})),
            {code:"DDD",day:2,distanceKm,arrival,departure:arrival},
            {code:"END",day:2,distanceKm:300,arrival:"06:00"}
        ];
        const raw={trainNumber,trainName:"Express",runningDays:"MON",stops:stops.map(r=>({...r,name:r.code}))};
        db.save(provider,normalize(raw),databaseFile,raw);
    }
    add("01234",["BBB"],"02:05",200);
    add("01234",["BBB"],"02:05",200,"RailYatri");
    add("01235",["BBB"],"02:15",205);
    add("01236",["BBB","CCC","BBB"],"04:05",220);
    add("01237",[],"01:05",180);
    const data=await get("aaa/ddd?date=2026-12-15",200,1);
    assert.equal(data.count,3);
    assert.equal(data.totalTrains,4);
    assert.deepEqual(data.routes[0],{
        stations:["AAA","BBB","DDD"].map(code=>({stationCode:code,stationName:code})),
        intermediateStops:1,minDistanceKm:100,maxDistanceKm:105,minTravelMinutes:120,maxTravelMinutes:130,
        trainCount:2,trainNumbers:["01234","01235"]
    });
    assert.equal(data.routes[1].intermediateStops,0);
    assert.deepEqual(data.routes[2].stations.map(s=>s.stationCode),["AAA","BBB","CCC","BBB","DDD"]);
    const via=await get("AAA/DDD?via=bbb",200,1);
    assert.equal(via.via,"BBB");
    assert.equal(via.totalTrains,3);
    for (const path of ["DDD/AAA","AAA/DDD?via=ORG","AAA/DDD?via=END","AAA/DDD?date=2026-12-14"])
        assert.deepEqual((await get(path)).routes,[]);
    for (const path of ["AAA/AAA","AAA/DDD?via=DDD","AAA/DDD?via=BBB&via=CCC","AAA/DDD?date=2026-02-30","123/DDD","AAA/DDD?other=1"])
        await get(path,400);
});
