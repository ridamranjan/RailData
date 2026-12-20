"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const live=require("../../../../src/api/v1/live-train-status/request");
const {ApiError}=require("../../../../src/common/error");
const parse=(provider,html,date="2026-12-17")=>require("../../../../src/common/provider/"+provider+"/live").parse(html,"01234",date);
const date="2026-12-17",now=Date.parse(date);

test("a timeline shares a directory snapshot and releases it before the next request",t=>{
    const {DatabaseSync}=require("node:sqlite");
    const {join,dirname}=require("node:path");
    const file=require("../../../../test-support/database")(t);
    const timeline=require("../../../../src/api/v1/live-train-status/timeline");
    const db=new DatabaseSync(join(dirname(file),"station-amenities.sqlite"));
    try {
        db.exec(`CREATE TABLE station_directory(code TEXT PRIMARY KEY,name TEXT);
            CREATE TABLE station_locations(code TEXT PRIMARY KEY,latitude REAL,longitude REAL);
            CREATE TABLE station_location_review(code TEXT PRIMARY KEY);
            INSERT INTO station_directory VALUES ('AAA','Alpha'),('BBB','Beta');
            INSERT INTO station_locations VALUES ('AAA',21,80),('BBB',25,85);
            INSERT INTO station_location_review VALUES ('BBB')`);
        const route=["AAA","BBB","CCC","AAA"].map((stationCode,distanceKm)=>({stationCode,distanceKm,pass:true}));
        const read=()=>timeline({route,current:1,status:"running"},"01234",date,file).data.timeline.map(s=>s.coordinates);
        const point={latitude:21,longitude:80};
        assert.deepEqual(read(),[point,null,null,point]);
        db.exec("INSERT INTO station_location_review VALUES ('AAA')");
        assert.deepEqual(read(),[null,null,null,null]);
    } finally { db.close(); }
});

test("NTES shows a non-stopping position and separates forecasts across midnight",()=>{
    const html='<header><b>01234 - TEST</b> Start Date : 17-Dec-2026</header>'+
        '<div class="nonStopRow currentStation"><div><div><b>B - BB</b><b>4</b> KMs</div></div></div>'+
        '<div class="stopRow"><div>23:55 17-Dec 00:04 18-Dec*</div><div><div><b>C</b><b>CC</b></div><div>DSTN</div></div></div>';
    const timeline=require("../../../../src/api/v1/live-train-status/timeline");
    const {data}=timeline(parse("NTES",html),"01234",date,":memory:");
    assert.equal(data.progress.currentStationIndex,1);
    assert.equal(data.currentStationCode,"BB");
    assert.equal(data.timeline[0].type,"intermediate");
    assert.equal(data.timeline[0].status,"current");
    assert.equal(data.timeline[1].status,"upcoming");
    assert.deepEqual(data.timeline[1].arrival,{scheduled:"23:55 17-Dec",actual:"00:04 18-Dec",delay:"00:09"});
    assert.throws(()=>parse("NTES",html,"2026-12-16"),{code:"NOT_FOUND"});
});

test("NTES counts the completed destination once and preserves its marker",()=>{
    const timeline=require("../../../../src/api/v1/live-train-status/timeline");
    const {data}=timeline({status:"completed",current:2,message:"Arrived at C(CC) at 21:49 17-Dec (Delay: 00:04)",
        route:[{stationCode:"AA",distanceKm:0,departure:{scheduled:"21:15 17-Dec"}},
            {stationCode:"BB",pass:true,distanceKm:15},
            {stationCode:"CC",distanceKm:30,arrival:{scheduled:"21:45 17-Dec",actual:"21:49 17-Dec"}}]
    },"01234",date,":memory:");
    assert.equal(data.progress.passedStations,3);
    assert.equal(data.progress.remainingStations,0);
    assert.equal(data.progress.percent,100);
    assert.equal(data.trainDelay,4);
    assert.deepEqual(data.timeline.map(s=>s.status),["passed","passed","current"]);
    assert.equal(data.timeline[1].arrival.scheduled,"21:30");
    assert.equal(data.timeline[2].departure.actual,"DSTN");
    assert.deepEqual(data.coachPosition,[]);
});

test("Spot Your Train selects the requested journey and only one formation",()=>{
    const {parseSpot}=require("../../../../src/common/provider/NTES/live");
    const modal='<div class="modal-content"><h4>Coach Position  : 01234 | A | 17-Dec</h4>'+
        '<table><tr><td><div><div>CC</div><div><b>C14</b></div><div>7</div></div></td></tr></table></div>';
    const html='<h3>01234 TEST</h3><div id="train18-dec-2026">'+modal+'</div>'+
        '<div id="train17-dec-2026"><h4>Last Updates On</h4><font>17-Dec-2026 21:53</font>'+modal+modal+'</div>';
    const details=parseSpot(html,"01234",date);
    assert.equal(details.updatedAt,"17-Dec-2026 21:53");
    assert.equal(details.coachPosition.length,1);
    const [coach]=details.coachPosition;
    assert.deepEqual(coach,{type:"CC",number:"C14",position:"7",coachClass:"CC"});
    assert.deepEqual(parseSpot(html,"01234","2026-12-16"),{});
    assert.deepEqual(parseSpot(html,"01235",date),{});
});

test("RailYatri interleaves pass-through stations and next halt",()=>{
    const ltsData={success:true,train_number:"01234",train_start_date:date,source:"A",destination:"E",
        current_station_code:"C",si_no:3,status:"T",previous_stations:[{si_no:1,station_code:"A",
            non_stops:[{station_code:"B",si_no:2}]}],upcoming_stations:[
            {station_code:"",si_no:0,non_stops:[{station_code:"D",si_no:4}]},
            {station_code:"E",si_no:5,eta:"11:00"}]};
    const page='<script id="__NEXT_DATA__">'+JSON.stringify({props:{pageProps:{ltsData}}})+'</script>';
    const {data}=live.normalize(parse("RailYatri",page),"RailYatri","01234",date);
    assert.deepEqual(data.route.map(s=>s.stationCode),["A","B","C","D","E"]);
    assert.equal(data.intermediateCount,3);
    assert.equal(data.nextStop.estimatedArrival,"11:00");
});

test("RailTribe verifies the selected date and converts times to IST",()=>{
    const page='<h1>01234 Test live status</h1><a aria-current="page" href="/live/train/01234?date=2026-12-17"></a>'+
        '<li class="lt-stop done" data-d="1797417540000"><span class="lv-code">HWH</span></li>';
    assert.equal(parse("RailTribe",page).route[0].actualDeparture,"16:09");
    assert.throws(()=>parse("RailTribe",page,"2026-12-16"),{code:"NOT_FOUND"});
});

test("RailTribe marks the reported pass-through within its current segment",async()=>{
    const route=["A","B","C","D","E"].map((stationCode,index)=>({stationCode,pass:index>0 && index<4}));
    const sources=new Map([
        ["RailTribe",async()=>({route:[route[0],route[4]],current:0,status:"running"})],
        ["RailYatri",async()=>({route,current:2,status:"running"})]
    ]);
    const {data}=await live("01234",{now,date,provider:"RailTribe",sources});
    assert.equal(data.currentStation.stationCode,"C");
    assert.equal(data.currentStation.isHalt,false);
    assert.equal(data.nextStop.stationCode,"E");
    assert.deepEqual(data.route.map(s=>[s.stationCode,s.position]),[
        ["A","passed"],["B","passed"],["C","current"],["D","upcoming"],["E","upcoming"]
    ]);
});

test("RedBus reports the exact intermediate station and preserves its group",async()=>{
    const response={trainNumber:"01234",consideredRunningDate:"20261217",currentlyAtCode:"C",
        runningStatus:{status:"Delayed",runningStatusMessage:"Crossed"},stations:[
            {stationCode:"A",departureTime:"09:00",hasDeparted:true,intermediateStations:[
                {stationCode:"B"},{stationCode:"C",scheduledTime:"09:20"},{stationCode:"D"}
            ]},
            {stationCode:"E",arrivalTime:"10:00",hasArrived:false}
        ]};
    const sources=new Map([["RedBus",async()=>parse("redBus",response)]]);
    const {data}=await live("01234",{now,date,provider:"redbus",sources});
    assert.equal(data.provider,"RedBus");
    assert.deepEqual(data.route.map(s=>[s.stationCode,s.position]),[
        ["A","passed"],["B","passed"],["C","current"],["D","upcoming"],["E","upcoming"]
    ]);
    assert.equal(data.currentStation.isHalt,false);
    assert.deepEqual(data.groupedRoute.map(s=>[s.stationCode,s.Intermediate.map(p=>p.position)]),[
        ["A",["passed","current","upcoming"]],["E",[]]
    ]);
    assert.equal(data.nextStop.estimatedArrival,"10:00");
    assert.equal(data.route[0].actualDeparture,"09:00");
    assert.equal(parse("redBus",{...response,currentlyAtCode:"E"}).current,4);
    assert.equal(parse("redBus",{...response,currentlyAtCode:"Z"}).current,-1);
    assert.equal(parse("redBus",{...response,runningStatus:{status:"Scheduled"}}).current,-1);
    assert.throws(()=>parse("redBus",response,"2026-12-16"),{code:"NOT_FOUND"});
});

test("Consensus reports corroboration and selects the full route over a partial report",async()=>{
    const full={route:[{stationCode:"A"},{stationCode:"B",pass:true},{stationCode:"C"}],
        current:1,status:"running"};
    const partial={route:[{stationCode:"B",haltUnknown:true}],current:0,status:"running",partialRoute:true};
    const sources=new Map([
        ["eRail",async()=>({...full,current:0})],
        ["RailRestro",async()=>full],
        ["RailJournal",async()=>partial],
        ["RedBus",async()=>{throw new ApiError("SERVICE_UNAVAILABLE");}]
    ]);
    const providerLog=[];
    const {data}=await live("01234",{now,date,provider:"Consensus",sources,providerLog});
    assert.equal(data.currentStation.stationCode,"B");
    assert.deepEqual(data.locationAgreement.agreeingProviders,["RailRestro","RailJournal"]);
    assert.equal(data.locationAgreement.confirmed,true);
    assert.equal(data.locationAgreement.reports.length,3);
    assert.equal(providerLog.find(entry=>entry.provider==="RedBus").status,503);
    assert.equal(data.groupedRoute[0].Intermediate[0].position,"current");
    sources.delete("RailJournal");
    const tied=await live("01234",{now,date,provider:"Consensus",sources});
    assert.equal(tied.data.locationAgreement.confirmed,false);
});

test("RailJournal uses the dated snapshot and leaves unreported halt types unknown",()=>{
    const snapshot={status:true,timestamp:"2026-12-17 12:20:00",data:[{
        train_no:"01234",train_name:"Example",start_date:"17 Dec",actual_time:"17 Dec 12:15",
        station_code:"A",next_station_code:"B"
    }]};
    const {data}=live.normalize(parse("RailJournal",snapshot),"RailJournal","01234",date);
    assert.equal(data.currentStation.stationCode,"A");
    assert.equal(data.currentStation.isHalt,null);
    assert.equal(data.nextStop,null);
    assert.equal(data.intermediateCount,0);
    assert.equal(data.partialRoute,true);
    assert.throws(()=>parse("RailJournal",snapshot,"2026-12-16"),{code:"NOT_FOUND"});
});

test("WhereIsMyTrain partial timeline retains last reported departure",()=>{
    const card=code=>'<div class="bg-green-50"><div><div><h3>Station ('+code+')</h3></div></div>ARRIVAL 12:10 PM 12:00 PM DEPARTURE 01:15 PM 01:00 PM</div>';
    const result=parse("WhereIsMyTrain",'<title>Live Train Running Status of Express (01234)</title>Destination: PURI '+card("ST")+card("KUR"));
    assert.equal(result.status,"unknown");
    assert.equal(result.route[1].actualDeparture,"13:15");
    assert.equal(result.route[1].scheduledArrival,"12:00");
});

test("Sequential skips undated providers for explicit dates and stops on success",async()=>{
    const sources=new Map(live.providers.map(name=>[name,async()=>{
        if (name==="NTES" || name==="RailYatri") throw new ApiError("NOT_FOUND");
        return {route:[{stationCode:"A"}],current:0,status:"running"};
    }]));
    for (const dated of [true,false]) {
        const providerLog=[];
        const {data}=await live("01234",{now,date:dated?date:undefined,provider:"Sequential",sources,providerLog});
        assert.equal(data.provider,dated?"RailTribe":"WhereIsMyTrain");
        assert.equal(data.journeyDate,dated?date:null);
        assert.deepEqual(providerLog.map(p=>p.status),[404,404,200]);
    }
});

test("HTTP rejects invalid inputs before contacting providers",async t=>{
    const server=require("../../../../src/server")({databaseFile:":memory:"});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>server.close());
    for (const path of ["00000","request/bad/12345","12345?date=invalid","12345?date=x&date=y","request/WhereIsMyTrain/22828?date="+new Date().toISOString().slice(0,10)]) {
        const res=await fetch("http://127.0.0.1:"+server.address().port+"/api/v1/live-train-status/"+path);
        assert.equal(res.status,400,path);
        assert.notEqual(res.headers.get("x-api-usage"),"1");
    }
});
