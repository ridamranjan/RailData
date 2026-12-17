"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const createServer=require("../../../../src/server");
const {parse}=require("../../../../src/common/provider/NTES/live-station");

const board=`<table><tr><th>1 Train departing from/arriving at ST- SURAT in next 8 Hrs. going to BRC</th></tr>
<tr><td>1</td><td><b>01234</b> | <b>Express</b><br><font>(ST-ADI) SUPERFAST<br>SL,GEN</font>
<span onclick="onTrainStatus('01234',this,'18-Dec-2026')">See Train Status</span></td>
<td>Source</td><td><font>00:30*</font> <span>01:42 Hrs.</span> <font>22:48</font></td><td><b>2*</b></td></tr></table>`;

test("NTES rejects partial, mismatched and malformed boards",()=>{
    for(const html of [board.replace("1 Train","2 Trains"),board.replace("BRC","NDLS"),"blocked"]){
        assert.throws(()=>parse(html,"ST","BRC",8),{code:"SERVICE_UNAVAILABLE"});
    }
});

test("NTES live station validates filters, sends both station codes and accepts explicit empty boards",async t=>{
    t.mock.method(Date,"now",()=>Date.parse("2026-12-17T23:30:00+05:30"));
    const server=createServer({databaseFile:":memory:"});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const client=globalThis.fetch;
    const get=path=>client("http://127.0.0.1:"+server.address().port+"/api/v1/live-station/"+path);
    const calls=[];
    const mock=t.mock.method(globalThis,"fetch",async(url,init)=>{
        const path=new URL(url);
        if(path.pathname.endsWith("GetCSRFToken")) return Response.json(["field","token"]);
        if(!init.body) return new Response("");
        assert.equal(path.searchParams.get("opt"),"LiveStation");
        const fields=new URLSearchParams(init.body);
        const hours=fields.get("nHr");
        calls.push([fields.get("jFromStationInput"),fields.get("jToStationInput"),hours]);
        return new Response(fields.get("jToStationInput")?board:"<h4>No Trains at given Station ST- SURAT in next "+hours+" Hrs.</h4>");
    });
    for(const path of ["123","ST?hours=9","ST?hours=0&minutes=59","ST?minutes=59","ST?hours=0&minutes=1","ST?hours=0","ST?minutes=60","ST?hours=8&minutes=1","ST?minutes=-2","ST?to=st","ST?to=123","ST?hours=4&hours=8","ST?date=bad"]){
        const res=await get(path);
        assert.equal(res.status,400,path);
        assert.equal(res.headers.get("x-api-usage"),"0");
    }
    assert.equal(mock.mock.callCount(),0);
    for(const path of ["ST","ST?hours=8"]){
        const result=await (await get(path)).json();
        assert.deepEqual(result.data.trains,[]);
    }
    const res=await get("st?hours=4&to=brc");
    assert.equal(res.headers.get("x-api-usage"),"1");
    const {data}=await res.json();
    assert.equal(data.hours,4);
    assert.equal((await (await get("ST?hours=7&minutes=59&to=BRC")).json()).data.count,1);
    assert.equal((await (await get("ST?hours=1&minutes=0&to=BRC")).json()).data.count,1);
    assert.equal((await (await get("ST?hours=8&minutes=0&to=BRC")).json()).data.count,1);
    assert.equal((await (await get("ST?to=BRC")).json()).data.hours,8);
    assert.deepEqual(calls,[["ST","","8"],["ST","BRC","8"]]);
    const [train]=data.trains;
    assert.equal(train.trainNo,"01234");
    assert.equal(data.totalTrains,data.count);
    assert.equal(train.arrival.actual,"SRC");
    assert.equal(train.arrival.scheduled,"");
    assert.equal(train.departure.actual,"00:30");
    assert.equal(train.departure.scheduled,"22:48");
    assert.equal(train.departure.delay,"01:42 Hrs.");
    assert.equal(train.departure.delayed,true);
    assert.equal(train.cancelled,null);
    assert.equal(train.runDate,train.journeyDate);
    assert.equal(train.dest,"ADI");
    assert.equal(train.sourceName,"SURAT");
    assert.equal(train.platform,"2");
    assert.equal(train.classesSource,"NTES");
    assert.equal(train.departure.delayMinutes,102);
    assert.equal(train.departure.estimated,true);
    assert.equal(train.platformNumber,"2");
    assert.equal(train.platformEstimated,true);
});
