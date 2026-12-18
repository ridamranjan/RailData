"use strict";
const temporaryDatabase = require("../../../../test-support/database");
const test=require("node:test");
const assert=require("node:assert/strict");
const create=require("../../../../src/api/v1/live-station/sync");

test("shared eight-hour board persists across restart, refreshes automatically and retires idle pairs",async t=>{
    t.mock.timers.enable({apis:["Date","setTimeout"],now:Date.parse("2026-12-18T00:00Z")});
    let read;
    const file = temporaryDatabase(t, () => read?.close());
    let calls=0;
    const lookup=async(stationCode,to,hours)=>{
        calls++;
        assert.equal(hours,8);
        return {data:{stationCode,to,hours,count:0,trains:[]}};
    };
    read = create(file,lookup);
    await Promise.all([read("ST",null),read("ST",null)]);
    assert.equal(calls,1);
    read.close();
    read=create(file,lookup);
    read.start();
    await read("ST",null);
    assert.equal(calls,1);
    t.mock.timers.tick(300000);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls,2);
    assert.equal(read.status().state,"recorded");
    t.mock.timers.tick(1800000);
    assert.equal(read.status().count,0);
    assert.equal(calls,2);
});

test("failed refresh preserves the last success but never serves expired rows",async()=>{
    let now=1000;
    const read=create(":memory:",async()=>{
        if (now>1000) throw Error("offline");
        return {data:{stationCode:"ST",to:null,hours:8,count:0,trains:[]}};
    },()=>now);
    await read("ST",null);
    now+=300000;
    await assert.rejects(read("ST",null),/offline/);
    assert.equal(read.status().lastAt,1000);
    assert.equal(read.status().failed,1);
    read.close();
});
