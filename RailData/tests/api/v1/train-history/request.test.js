"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {mkdtempSync,rmSync} = require("node:fs");
const {join} = require("node:path");
const {tmpdir} = require("node:os");
const history = require("../../../../src/api/v1/train-history/request");
const {parse} = require("../../../../src/common/provider/RailYatri/history");
const createServer = require("../../../../src/server");
const now = Date.parse("2020-12-16T18:35:00Z");
const date = "2020-12-15";
function run(overrides={}) {
    const ltsData = {
        success:true,train_number:"01234",train_name:" Test ",train_start_date:date,
        at_dstn:true,source:"A",destination:"C",current_station_code:"C",cur_stn_sta:"09:40",eta:"09:35",delay:0,
        previous_stations:[
            {station_code:"A",std:"12:00",etd:"12:00"},
            {station_code:"B",sta:"23:55",eta:"00:05",std:"23:59",etd:"00:15",platform_number:3},
            {station_code:"BB",sta:"01:00",eta:"--",std:"01:05"}
        ],...overrides
    };
    return parse(`<script id="__NEXT_DATA__">${JSON.stringify({props:{pageProps:{ltsData}}})}</script>`,"01234",date);
}

test("completed journeys preserve zero, midnight, missing times and early arrival",()=>{
    const {stations,totalStations}=run();
    assert.equal(totalStations,4);
    assert.deepEqual(stations.map(s=>s.arrivalDelay),[null,10,null,-5]);
    assert.deepEqual(stations.map(s=>s.departureDelay),[0,16,null,null]);
    assert.equal(stations[1].platformNumber,"3");
    assert.equal(stations[2].actualArrival,null);
    assert.equal(stations.at(-1).actualDeparture,null);
});

test("reject mismatched journeys and incomplete runs",()=>{
    for (const change of [{train_number:"12345"},{train_start_date:"2026-12-16"},{at_dstn:false},{current_station_code:"B"}])
        assert.throws(()=>run(change),{code:"NOT_FOUND"});
});

test("default IST date, historical cache reuse, HTTP validation and usage",async t=>{
    const dir=mkdtempSync(join(tmpdir(),"rail-history-"));
    const databaseFile=join(dir,"test.sqlite");
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const result=await history("01234",{now,databaseFile,fetchRun:(number,start,days)=>{
        assert.deepEqual([number,start,days],["01234",date,2]);
        return run();
    }});
    const server=createServer({databaseFile});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>server.close());
    const get=path=>fetch("http://127.0.0.1:"+server.address().port+"/api/v1/train-history/"+path);
    const response=await get("01234?date="+date);
    assert.equal(response.headers.get("x-api-usage"),"1");
    assert.deepEqual(await response.json(),result);
    for (const [path,status] of [["00000",400],["01234?date=2026-02-30",400],["01234?date=2999-01-01",400],
        ["01234?date=a&date=b",400],["01234?date=2000-01-01",404],["request/NTES/01234",404]]) {
        const res=await get(path);
        assert.equal(res.status,status,path);
        assert.notEqual(res.headers.get("x-api-usage"),"1");
    }
});
