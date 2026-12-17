"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const createServer=require("../../../../src/server");

async function fixture(t,{overlapRequests=false}={}) {
    const server=createServer({databaseFile:":memory:"});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>server.close());
    const client=global.fetch;
    const calls=[];
    const state={};
    // Hold the first upstream response until both HTTP handlers have started.
    // A clean checkout has no saved schedule to cache a completed chart.
    const bothStarted=Promise.withResolvers();
    if (overlapRequests) {
        let started=0;
        server.on("request",()=>{
            if (++started===2) bothStarted.resolve();
        });
    }
    t.mock.method(global,"fetch",async(url,options)=>{
        assert.equal(options.method,"POST");
        assert.ok(url.startsWith("https://www.irctc.co.in/online-charts/api/"));
        const q=JSON.parse(options.body);
        calls.push(q);
        if (url.endsWith("trainComposition")) {
            if (overlapRequests) await bothStarted.promise;
            if (state.timeout) {
                state.timeout=false;
                throw new DOMException("Timed out","TimeoutError");
            }
            if (state.pending) return Response.json({error:"Chart not prepared"});
            return Response.json({trainNo:"12345",trainName:"SARAIGHAT EXP",trainStartDate:"2026-12-17",remote:"NJP",
                from:"HWH",to:"GHY",chartOneDate:"2026-12-17 16:15:00",chartTwoDate:state.first?null:"2026-12-18 00:05:00",
                cdd:[{classCode:"3A",coachName:"B1"},{classCode:"SL",coachName:"S1"}]});
        }
        if (url.endsWith("vacantBerth")) {
            if (state.fail) return Response.json({error:"unavailable"});
            return Response.json({vbd:[{coachName:"B1",berthNumber:46,from:"NJP",to:"NOQ",splitNo:1},
                {coachName:"B1",berthNumber:46,from:"NBQ",to:"GHY",splitNo:2}]});
        }
        return Response.json({coachName:q.coach,bdd:[{berthNo:1,enable:true,bsd:[
            {from:"NJP",to:"NOQ",quota:"GN",occupancy:false,privateField:"omit"}]}]});
    });
    const get=suffix=>client("http://127.0.0.1:"+server.address().port+"/api/v1/reservation-chart/"+suffix);
    return {get,calls,state};
}

test("reservation chart uses the returned origin date, preserves splits and shares requests",{timeout:10000},async t=>{
    const {get,calls}=await fixture(t,{overlapRequests:true});
    const path="12345/njp?date=2026-12-18&class=3a&coach=b1";
    const responses=await Promise.all([get(path),get(path)]);
    for (const res of responses) {
        assert.equal(res.status,200);
        assert.equal(res.headers.get("x-api-usage"),"1");
        const {data}=await res.json();
        assert.equal(data.chart,2);
        assert.equal(data.coachCount,2);
        assert.equal(data.vacancies[0].segmentCount,2);
        assert.equal(data.partial,false);
        assert.equal(data.coachDetails[0].berths[0].segments[0].occupied,false);
        assert.ok(!JSON.stringify(data).includes("privateField"));
    }
    assert.equal(calls.length,3);
    assert.equal(calls[0].jDate,"2026-12-18");
    assert.equal(calls[1].jDate,"2026-12-17");
    assert.equal(calls[1].chartType,2);
    assert.equal(calls[1].remoteStation,"NJP");
    assert.equal(calls[2].coach,"B1");
    await get(path+"&chart=1");
    assert.equal(calls[4].chartType,1);
});

test("reservation chart rejects invalid input and retries incomplete or pending charts",async t=>{
    const {get,calls,state}=await fixture(t);
    for (const path of ["00000/HWH","12345/!","12345/HWH?date=2026-02-30","12345/HWH?chart=3",
        "12345/HWH?coach=B1&coach=B2","12345/HWH?unknown=1"]) {
        assert.equal((await get(path)).status,400,path);
    }
    assert.equal(calls.length,0);
    state.pending=true;
    const path="12345/NJP?class=3A";
    const pending=await get(path);
    assert.equal(pending.status,422);
    assert.equal(pending.headers.get("x-api-usage"),"0");
    assert.equal((await pending.json()).error.code,"CHART_NOT_PREPARED");
    state.pending=false;
    state.first=true;
    assert.equal((await get(path+"&chart=2")).status,422);
    state.fail=true;
    const {data}=await (await get(path)).json();
    assert.equal(data.chart,1);
    assert.equal(data.partial,true);
    assert.equal(data.unavailable[0].section,"vacancies");
    state.fail=false;
    assert.equal((await (await get(path)).json()).data.partial,false);
    assert.equal((await get(path+"&coach=S1")).status,404);
});

test("complete charts survive reopening SQLite until destination arrival on day two",async t=>{
    const fs=require("node:fs");
    const path=require("node:path");
    const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"chart-cache-"));
    const file=path.join(dir,"reservations.sqlite");
    const createCache=require("../../../../src/common/reservation-cache");
    const createChart=require("../../../../src/api/v1/reservation-chart/request");
    const end=Date.parse("2026-12-18T09:40:00+05:30");
    const policy=require("../../../../src/api/v1/reservation-chart/expiry")(
        ()=>({trainInfo:{destination_day:2,to_time:"09:40"}}),()=>0);
    let now=end-86400000,calls=0,cache=createCache(file,()=>now);
    t.after(()=>{cache.close();fs.unlinkSync(file);fs.rmdirSync(dir);});
    t.mock.method(global,"fetch",async url=>{
        calls++;
        return Response.json(url.endsWith("trainComposition")?
            {trainNo:"12345",trainStartDate:"2026-12-17",remote:"HWH",from:"HWH",chartOneDate:"2026-12-17 08:00:00",chartTwoDate:"2026-12-17 15:50:00",
                cdd:[{coachName:"B1",classCode:"3A"}]}:{vbd:[]});
    });
    const get=()=>createChart(cache,policy)("12345","HWH",new URLSearchParams("date=2026-12-17"));
    const initial=await get();
    assert.equal(calls,2);
    cache.close();
    cache=createCache(file,()=>now);
    now=end-1;
    assert.deepEqual(await get(),initial);
    assert.equal(calls,2);
    now=end;
    await get();
    assert.equal(calls,4);
});

test("one transient IRCTC timeout retries without repeating successful detail calls",async t=>{
    const {get,calls,state}=await fixture(t);
    state.timeout=true;
    const response=await get("12345/NJP?class=3A");
    assert.equal(response.status,200);
    assert.equal(calls.filter(c=>!c.cls).length,2);
    assert.equal(calls.filter(c=>c.cls).length,1);
});

test("latest chart keeps the first chart through refresh failures and upgrades when ready",async t=>{
    const policy=require("../../../../src/api/v1/reservation-chart/expiry")(
        ()=>({trainInfo:{destination_day:2,to_time:"09:40"},route:[{stnCode:"HWH",day:1,departure:"16:05"}]}),()=>20);
    let now=Date.parse("2026-12-17T08:00:00+05:30");
    const cache=require("../../../../src/common/reservation-cache")(":memory:",()=>now);
    t.after(()=>cache.close());
    const first={success:true,data:{trainStartDate:"2026-12-17",chartingStation:"HWH",
        chart:1,partial:false,coaches:[],coachDetails:[],vacancies:[]}};
    assert.equal(policy.expiresAt(first.data),Date.parse("2026-12-18T10:00:00+05:30"));
    let calls=0;
    const get=()=>cache.get("chart","IRCTC",{chart:0},async()=>{
        if (++calls===1) return first;
        if (calls===2) throw new Error("timeout");
        if (calls===3) return {success:true,data:{partial:true}};
        return {success:true,data:{...first.data,chart:2,secondChartAt:"2026-12-17 15:50:00"}};
    },undefined,policy);
    await get();
    now+=3600000;
    assert.equal((await get()).data.chart,1);
    assert.equal(calls,1);
    now=Date.parse("2026-12-17T15:50:00+05:30");
    assert.equal((await get()).data.chart,1);
    assert.equal((await get()).data.chart,1);
    assert.equal((await get()).data.chart,2);
    now+=3600000;
    assert.equal((await get()).data.chart,2);
    assert.equal(calls,4);
});
