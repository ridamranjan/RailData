"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const createServer = require("../../../../src/server");
const db = require("../../../../src/common/trains/database");
const {sync,enrich} = require("../../../../src/sync-trains");
const request = require("../../../../src/api/v1/trains-by-name/request");

function setup(t) {
    const folder = mkdtempSync(join(tmpdir(),"rail-names-"));
    t.after(()=>rmSync(folder,{recursive:true,force:true}));
    return join(folder,"names.sqlite");
}

test("directory search deduplicates numbers, preserves zeros and returns ten ordered summaries", async t=>{
    const databaseFile = setup(t);
    db.importDirectory(Array.from({length:12},(_,i)=>String(2811+i).padStart(5,"0")+" - BBS-YPR SPECIAL").reverse(),databaseFile);
    const record = {success:true,data:{
        trainInfo:{train_no:"02811",train_name:"BBS-YPR SPECIAL",running_days:"0000010",type:"TRAIN ON DEMAND",
            from_time:"19:15",travel_time:"29:00 hrs"},route:[{stnCode:"BBS"},{stnCode:"YPR"}]
    }};
    db.save("NTES",record,databaseFile);
    for (let n=2812;n<=2821;n++) {
        db.save("NTES",{success:true,data:{...record.data,trainInfo:{...record.data.trainInfo,train_no:"0"+n}}},databaseFile);
    }
    const fetched = db.read("NTES","02811",databaseFile).fetchedAt;
    const {data} = request.readStored("bbs",{databaseFile});
    assert.equal(data.query,"bbs");
    assert.equal(data.count,10);
    assert.equal(data.trains.length,10);
    assert.deepEqual(data.trains[0],{trainNo:"02811",trainName:"BBS-YPR SPECIAL",daysOfRun:"SAT",
        trainType:"TRAIN ON DEMAND",sourceDeparture:"19:15",travelMinutes:1740,scheduleFetchedAt:fetched});
    assert.equal(data.trains.at(-1).trainNo,"02820");
    assert.equal(request.readStored("bbs",{databaseFile,count:12}).data.count,11);
    assert.equal(request.readStored("%",{databaseFile}).data.count,0);
    assert.equal(request.readStored("yPr   special",{databaseFile}).data.count,10);
    assert.equal(request.compare("bbs",{databaseFile}).data.records.NTES.length,10);
    assert.equal(request.compare("bbs",{databaseFile,count:11}).data.records.NTES.length,11);
});

test("name routes handle encoded names, invalid input, empty matches and provider failures", async t=>{
    const databaseFile = setup(t);
    db.importDirectory(["01234 - TEST EXPRESS","01235 - TEST EXPRESS"],databaseFile);
    const server = createServer({databaseFile});
    t.after(()=>server.close());
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const client = globalThis.fetch;
    const mock = t.mock.method(globalThis,"fetch",async()=>new Response("",{status:503}));
    const get = path=>client("http://127.0.0.1:"+server.address().port+"/api/v1/trains-by-name/"+path);
    for (const path of ["test?count=0","test?count=101","test?count=1.5","test?count=1&count=2","test?count=","%20","%ZZ","request/Consensus/test","request/unknown/test","x".repeat(161)]) {
        assert.equal((await get(path)).status,400);
    }
    assert.deepEqual(await (await get("missing")).json(),{success:true,data:{query:"missing",count:0,trains:[]}});
    assert.equal((await (await get("test%20express")).json()).data.count,0);
    assert.equal((await (await get("database/NTES/test")).json()).data.count,0);
    assert.equal(mock.mock.callCount(),0);
    const result = await (await get("request/ntes/test")).json();
    assert.equal(mock.mock.callCount(),0);
    assert.equal(result.data.count,0);
    assert.deepEqual(result.data.trains,[]);
});

test("RailYatri empty timetable object excludes only the failed match", async t=>{
    const databaseFile = setup(t);
    db.importDirectory(["01159 - CSMT BBS SPL","02812 - YPR BBS SPL"],databaseFile);
    t.mock.method(globalThis,"fetch",async url=>{
        if (!String(url).includes("railyatri.in")) return new Response("",{status:503});
        const trainTimeTable = String(url).endsWith("/01159") ? {trainScheduleDetail:{}} : {
            source_station_code:"YPR",destination_station_code:"BBS",
            trainScheduleDetail:[{
                train_number:"02812",train_name:"YPR BBS SPL",train_type:"EXPRESS",run_days:"MON",journey_class:{},
                route:[
                    {stop:true,station_code:"YPR",station_name:"YPR",day:1,std_min:270,distance_from_source:0},
                    {stop:true,station_code:"BBS",station_name:"BBS",day:2,sta_min:1800,distance_from_source:100}
                ]
            }]
        };
        return new Response('<script id="__NEXT_DATA__">'+JSON.stringify({props:{pageProps:{trainTimeTable}}})+'</script>');
    });
    await enrich(()=>{},databaseFile);
    const {data} = await request("bbs",{databaseFile,provider:"RailYatri"});
    assert.equal(data.count,1);
    assert.equal(data.trains[0].trainNo,"02812");
    assert.equal(db.read("RailYatri","01159",databaseFile),null);
    assert.equal(data.trains[0].daysOfRun,"MON");
    assert.equal(data.trains[0].travelMinutes,1530);
});

test("monthly directory sync supplies DAILY and reuses the actual fetch timestamp", async t=>{
    const databaseFile = setup(t);
    db.importDirectory(["01234 - TEST EXPRESS"],databaseFile);
    const html = [["01234 TEST EXPRESS"],["Days of Run: Daily","Type: EXPRESS"],
        ["Sr.","Station","Day","Arr. Dep.","Halt","Dist."],
        ["1","ALPHA<br>AAA","1","SRC 23:20","","0"],
        ["2","GAMMA CCC","2","01:45 DSTN","","110"]]
        .map(row=>"<tr><td>"+row.join("</td><td>")+"</td></tr>").join("");
    const mock = t.mock.method(globalThis,"fetch",async url=>String(url).includes("FetchTrainData")
        ? Response.json(["01234 - TEST EXPRESS"]) : String(url).includes("railyatri.in")
        ? new Response("",{status:503}) : String(url).includes("GetCSRFToken")
        ? Response.json(["test","mock"]) : new Response(html));
    assert.deepEqual(await sync(()=>{},databaseFile),{done:1,total:1,failed:0});
    const options = {databaseFile,provider:"NTES"};
    const result = await request("test",options);
    assert.equal(result.data.trains[0].daysOfRun,"DAILY");
    assert.equal(result.data.trains[0].travelMinutes,145);
    assert.equal(result.data.trains[0].scheduleFetchedAt,db.read("NTES","01234",databaseFile).fetchedAt);
    assert.deepEqual(await request("test",options),result);
    assert.equal(mock.mock.callCount(),5);
});

test("Seqential usage counts successful batches independently of failed attempts", async t=>{
    const databaseFile = setup(t);
    db.importDirectory(Array.from({length:12},(_,i)=>(10000+i)+" - BBS EXPRESS"),databaseFile);
    for(let i=1;i<=11;i++) {
        db.save(i===1 ? "NTES" : "IndianRailways",{success:true,data:{
            trainInfo:{train_no:String(10000+i),train_name:"BBS EXPRESS",type:"EXPRESS"},
            route:[{stnCode:"AAA"},{stnCode:"BBB"}]
        }},databaseFile);
    }
    const server = createServer({databaseFile});
    t.after(()=>server.close());
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const origin = "http://127.0.0.1:"+server.address().port;
    const client = globalThis.fetch;
    t.mock.method(globalThis,"fetch",async()=>new Response("",{status:503}));
    for(const [suffix,count,units] of [["?count=1",0,0],["",9,1],["?count=11",10,1],["?count=12",11,2]]) {
        const res = await client(origin+"/api/v1/trains-by-name/request/Seqential/bbs"+suffix);
        assert.equal(res.status,200);
        assert.equal(res.headers.get("X-API-Usage"),String(units));
        const {data} = await res.json();
        assert.equal(data.count,count);
        assert.equal(data.trains.length,count);
        assert.ok(data.trains.every(train=>train.trainNo!=="10000" && train.scheduleFetchedAt));
        const [row] = await (await client(origin+"/logs/data")).json();
        assert.equal(row.requestCount,units);
        assert.equal(row.providers,undefined);
    }
});
