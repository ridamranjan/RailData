"use strict";
const temporaryDatabase = require("../../../../test-support/database");
const test=require("node:test");
const assert=require("node:assert/strict");
const sync=require("../../../../src/api/v1/live-train-map/sync");
const snapshot=time=>({success:true,data:{lastSweepAt:new Date(time).toISOString(),count:1,trains:[{trainNo:"12010"}]}});
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test("a failed map sync retries every minute and clears its diagnostic on recovery",async t=>{
    t.mock.timers.enable({apis:["Date","setTimeout"],now:Date.parse("2026-12-18T08:00Z")});
    let calls=0;
    const read=sync(":memory:",()=>{
        if (++calls===1) throw new DOMException("private detail","TimeoutError");
        if (calls===2) return snapshot(Date.now()-600000);
        return snapshot(Date.now());
    });
    t.after(read.close);
    const seen=[];
    const unsubscribe=read.subscribe(value=>seen.push(value));
    read.start();
    await settle();
    assert.equal(read.status().failure,"The data provider timed out.");
    assert.equal(read.status().retryAt,Date.now()+60000);
    t.mock.timers.tick(60000);
    await settle();
    assert.equal(calls,2);
    assert.match(read.status().failure,/stale/);
    assert.equal(read.status().retryAt,Date.now()+60000);
    await assert.rejects(read(),{code:"SERVICE_UNAVAILABLE"});
    t.mock.timers.tick(60000);
    await settle();
    assert.equal(calls,3);
    assert.equal(read.status().state,"recorded");
    assert.equal(read.status().failure,null);
    assert.equal(read.status().retryAt,null);
    assert.deepEqual(seen,["failed-"+(Date.now()-120000),"failed-"+(Date.now()-60000),String(Date.now())]);
    unsubscribe();
    t.mock.timers.tick(60000);
    await settle();
    assert.equal(seen.length,3);
});

test("timer refreshes without traffic, serves the last complete result while busy and swaps once",async t=>{
    t.mock.timers.enable({apis:["Date","setTimeout"],now:Date.parse("2026-12-17T12:00Z")});
    let calls=0,finish;
    const read=sync(":memory:",()=>{
        calls++;
        if (calls===1) return snapshot(Date.now());
        return new Promise(resolve=>{finish=resolve;});
    });
    t.after(read.close);
    read.start();
    await settle();
    const first=await read();
    t.mock.timers.tick(59999);
    assert.equal(await read(),first);
    assert.equal(calls,1);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(calls,2);
    assert.equal(read.status().state,"running");
    assert.equal(await read(),first);
    assert.equal(await read(),first);
    const second=snapshot(Date.now());
    finish(second);
    await settle();
    assert.equal(await read(),second);
    assert.equal(calls,2);
});

test("restart reuses the published snapshot and failed refreshes never extend its lifetime",async t=>{
    let read;
    const file = temporaryDatabase(t, () => read?.close());
    let now=Date.parse("2026-12-17T12:00Z"),calls=0;
    const lookup=()=>{if (++calls===2) throw new Error("offline");return snapshot(now);};
    read = sync(file,lookup,()=>now);
    const first=await read();
    read.close();
    now+=59999;
    read=sync(file,lookup,()=>now);
    assert.deepEqual(await read(),first);
    assert.equal(calls,1);
    now++;
    assert.deepEqual(await read(),first);
    await settle();
    assert.deepEqual(await read(),{...first,data:{...first.data,stale:true}});
    assert.equal(calls,2);
    now+=60000;
    await read();
    await settle();
    assert.equal((await read()).data.lastSweepAt,new Date(now).toISOString());
    assert.equal(calls,3);
});

test("a saved map snapshot expires after fifteen minutes of upstream failures",async()=>{
    let now=Date.parse("2026-12-17T12:00Z");
    const sweep=now;
    const read=sync(":memory:",()=>{
        if (now===sweep) return snapshot(sweep);
        throw new DOMException("timeout","TimeoutError");
    },()=>now);
    try {
        await read();
        now+=60000;
        await read();
        await settle();
        assert.equal((await read()).data.stale,true);
        now=sweep+15*60000+1;
        await assert.rejects(read(),{code:"SERVICE_UNAVAILABLE"});
    } finally { read.close(); }
});
