"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const pacing=require("../../src/common/trains/scan-pacing");

test("NTES concurrency rises gradually and backs off on errors, latency and throttling",()=>{
    let now=0;
    const p=pacing(()=>now);
    assert.equal(p.snapshot().limit,4);
    for(let i=0;i<100;i++) {now+=100;p.success(400);}
    assert.equal(p.snapshot().limit,8);
    assert.equal(p.snapshot().rate,10);
    p.success(7000);
    assert.equal(p.snapshot().limit,7);
    p.failure(500);
    assert.equal(p.snapshot().limit,3);
    p.failure(429,90000);
    assert.equal(p.snapshot().limit,1);
    assert.equal(p.snapshot().pauseUntil,100000);
    assert.equal(p.snapshot().rate,0);
});

test("wake invalidates suspended sessions and restarts the speed window",()=>{
    let now=0;
    const p=pacing(()=>now);
    const signal=p.signal;
    now=5000;
    p.success(100);
    assert.equal(p.snapshot().rate,0.2);
    now+=3600000;
    assert.equal(p.snapshot().rate,0);
    assert.equal(signal.aborted,true);
    assert.equal(p.signal.aborted,false);
    assert.equal(p.snapshot().limit,2);
    now+=5000;
    p.success(300);
    assert.equal(p.snapshot().rate,0.2);
});
