"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {create, normalize}=require("../../../../src/api/v1/live-train-map/request");
const { DatabaseSync } = require("node:sqlite");
const { dirname, join } = require("node:path");
const temporaryDatabase = require("../../../../test-support/database");
const {parse}=require("../../../../src/common/provider/RailJournal/map");

const train={train_no:"01234",start_date:"31 Dec",actual_time:"31 Dec 23:59",
    station_code:"A",next_station_code:"B",train_name:"Test",train_type:"SUF"};
const snapshot={status:true,timestamp:"2027-01-01 00:04:00",data:[train,train,
    {...train,start_date:"01 Jan 27",station_code:null,actual_time:"01 Jan 00:02"}]};

test("nationwide snapshot counts distinct journeys and rolls dates back across New Year",()=>{
    const {data}=parse(snapshot,code=>code?{code,lat:22,lon:75}:null,()=>null);
    assert.equal(data.count,2);
    assert.throws(()=>parse({...snapshot,count:50},()=>null,()=>null),{code:"SERVICE_UNAVAILABLE"});
    assert.equal(data.mappedCount,1);
    assert.equal(data.lastSweepAt,"2027-01-01T00:04:00.000+05:30");
    assert.deepEqual(data.trains.map(t=>t.journeyDate),["31-12-2026","01-01-2027"]);
    assert.equal(data.trains[0].lastChangedAt,"2026-12-31T23:59:00.000+05:30");
    assert.equal(data.trains[0].upcomingStation.code,"B");
    assert.equal(data.trains[1].currentStation,null);
    assert.equal(data.trains[0].trainNo,"01234");
});
test("map sweeps use local coordinates and pick up review changes on the next sweep", t => {
    const file = temporaryDatabase(t);
    const db = new DatabaseSync(join(dirname(file), "station-amenities.sqlite"));
    try {
        db.exec(`CREATE TABLE station_directory(code TEXT PRIMARY KEY, name TEXT);
            CREATE TABLE station_locations(code TEXT PRIMARY KEY, latitude REAL, longitude REAL);
            CREATE TABLE station_location_review(code TEXT PRIMARY KEY);
            INSERT INTO station_directory VALUES ('A','Alpha'),('B','Beta');
            INSERT INTO station_locations VALUES ('A',22,75),('B',23,76);
            INSERT INTO station_location_review VALUES ('B')`);
        const sweep = () => normalize({ ...snapshot, data: [train] }, file).data.trains[0];
        const first = sweep();
        assert.deepEqual(first.currentStation, { code: "A", name: "Alpha", lat: 22, lon: 75 });
        assert.deepEqual(first.upcomingStation, { code: "B", name: "Beta", lat: null, lon: null });
        db.exec("DELETE FROM station_location_review");
        assert.equal(sweep().upcomingStation.lat, 23);
    } finally {
        db.close();
    }
});

test("single upstream fetch for concurrent readers, short cache and stale feed rejection",async()=>{
    let calls=0,now=Date.parse("2027-01-01T00:04:00+05:30");
    const get=create(":memory:",async()=>{calls++;return snapshot;},()=>now);
    const [a,b]=await Promise.all([get(),get()]);
    assert.equal(a,b);
    assert.equal(a.data.mappedCount,0);
    await get();
    assert.equal(calls,1);
    now+=299999;
    await get();
    assert.equal(calls,1);
    now++;
    await get();
    assert.equal(calls,2);
    await new Promise(resolve=>setImmediate(resolve));
    now+=900000;
    assert.deepEqual(await get(),a); // Cached while the stale response is being checked.
    await new Promise(resolve=>setImmediate(resolve));
    await assert.rejects(get(),{code:"SERVICE_UNAVAILABLE"});
});
