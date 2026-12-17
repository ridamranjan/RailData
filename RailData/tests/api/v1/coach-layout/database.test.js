"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {mkdtempSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const cache=require("../../../../src/api/v1/coach-layout/database");

test("coach cache survives restart, isolates providers and dates and expires at the boundary",async t=>{
    let now=0,calls=0;
    const dir=mkdtempSync(join(tmpdir(),"rail-coach-"));
    const file=join(dir,"test.sqlite");
    let store=cache(file,()=>now);
    t.after(()=>{store.close();rmSync(dir,{recursive:true});});
    const trip=(date,train="12010")=>store.get("NTES",train,date,()=>{
        calls++;
        return {date,coachPosition:[{number:"C1",position:"1"}]};
    });
    const day="2026-12-17";
    const first=await trip(day);
    store.close();
    store=cache(file,()=>now);
    now=899999;
    assert.deepEqual(await trip(day),first);
    assert.equal(calls,1);
    await trip("2026-12-18");
    await trip(day,"12011");
    assert.equal(calls,3);
    now++;
    await trip(day);
    assert.equal(calls,4);
    const mate=date=>store.get("TrainMate","12010",date,()=>{
        calls++;
        return {coachCount:1,sequence:["E1"]};
    });
    await mate(day);
    const emt=await store.get("EaseMyTrip","12010",day,()=>({coachCount:1,coaches:[{number:"C1",position:1}]}));
    assert.equal(emt.coaches[0].number,"C1");
    now+=86399999;
    await mate("2026-12-18");
    assert.equal(calls,5);
    now++;
    await mate("2026-12-18");
    assert.equal(calls,6);
});

test("concurrent misses coalesce and failures or empty formations are never cached",async t=>{
    const store=cache(":memory:");
    t.after(store.close);
    let calls=0;
    const get=fn=>store.get("TrainMate","12010","",fn);
    const fail=()=>{calls++;throw new Error("offline");};
    await assert.rejects(Promise.all([get(fail),get(fail)]),/offline/);
    assert.equal(calls,1);
    await get(()=>({sequence:[],coachCount:0}));
    const fetch=()=>{calls++;return {sequence:["E1"],coachCount:1};};
    const [a,b]=await Promise.all([get(fetch),get(fetch)]);
    assert.deepEqual(a,b);
    assert.deepEqual(await get(fail),a);
    assert.equal(calls,2);
});
