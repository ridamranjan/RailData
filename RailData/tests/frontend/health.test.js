"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {runInNewContext}=require("node:vm");

function fixture(extraChecks=[],gate) {
    const script=readFileSync(join(__dirname,"../../frontend/health/app.js"),"utf8");
    const storage=new Map();
    const requests=[];
    const logs=[];
    let success=true;
    let now=Date.parse("2026-12-18T18:29:30Z");
    class Clock extends Date {
        static now(){ return now; }
    }
    function openPage() {
        const nodes={};
        function element(){
            return {children:[],parentElement:{},dataset:{},setAttribute(){},append(child){this.children.push(child);}};
        }
        const document={getElementById:id=>nodes[id]??=element(),createElement:element};
        document.getElementById("catalog").textContent=JSON.stringify({planned:[],checks:[...extraChecks,
            {slug:"train-history",path:"/api/v1/train-history/12345?date=2026-12-15",daysAgo:3}
        ]});
        let tick;
        runInNewContext(script,{
            RailTime:require("../../src/common/time"),document,window:{addEventListener(){}},Date:Clock,performance,AbortController,AbortSignal,
            setInterval:fn=>{tick=fn;},
            localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
            fetch:async path=>{
                if (path==="/health/recent") return Response.json(logs);
                requests.push(path);
                if (gate) await gate;
                return Response.json({success,data:{}},{status:success?200:503});
            }
        });
        return {nodes,tick};
    }
    return {openPage,requests,logs,advance:ms=>{now+=ms;},fail:()=>{success=false;}};
}

test("Health only receives recent successes and server failures in newest-first order", t => {
    const logs = require("../../src/monitoring/logs")(":memory:");
    t.after(logs.close);
    let now = Date.parse("2026-12-18T00:00:00Z");
    t.mock.method(Date, "now", () => now);
    logs.record("/expired", 200, 1);
    now += 86400000;
    logs.record("/request/Fallback/12345", 200, 2, [{ provider: "NTES" }]);
    logs.record("/invalid", 400, 3);
    logs.record("/offline", 503, 4);
    assert.deepEqual(JSON.parse(JSON.stringify(logs.recent())), [
        { time: now, path: "/offline", status: 503, duration: 4 },
        { time: now, path: "/request/Seqential/12345", status: 200, duration: 2 },
    ]);
    assert.equal(logs.read().length, 4);
});

test("Health restores completed results before loading recent request logs",async()=>{
    const {openPage,logs,fail}=fixture();
    logs.push({path:"/api/v1/train-history/12345",status:200,time:Date.parse("2026-12-18T18:29:00Z"),duration:1});
    async function visit() {
        const {nodes}=openPage();
        await new Promise(resolve=>setImmediate(resolve));
        return nodes.checkList.children[0].children;
    }
    const original=await visit();
    assert.equal(original[2].textContent,"Logged");
    await original[5].onclick();
    const restored=await visit();
    assert.equal(restored[2].textContent,"OK");
    assert.equal(restored[3].textContent,original[3].textContent);
    assert.equal(restored[4].textContent,original[4].textContent);
    fail();
    await restored[5].onclick();
    assert.equal((await visit())[2].textContent,"Failed");
});

test("Health persists the manual cooldown, caps it and resets it on hourly checks",async()=>{
    const {openPage,requests,advance}=fixture();
    let page=openPage();
    for (const minutes of [1,2,4,8,16,32,60]) {
        const before=requests.length;
        await page.nodes.runChecks.onclick();
        assert.equal(requests.length,before+1);
        page=openPage();
        assert.equal(page.nodes.runChecks.textContent,"Run all in "+minutes+":00");
        assert.equal(page.nodes.runChecks.disabled,true);
        advance(minutes*60000-1);
        await page.nodes.runChecks.onclick();
        assert.equal(requests.length,before+1);
        advance(1);
        page.tick();
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(page.nodes.runChecks.disabled,false);
    }
    assert.equal(requests.length,8);
    assert.equal(requests[0],"/api/v1/train-history/12345?date=2026-12-15");
    assert.equal(requests[1],"/api/v1/train-history/12345?date=2026-12-16");
    assert.match(page.nodes.refreshSchedule.textContent,/Manual runs · 0/);
    await page.nodes.runChecks.onclick();
    assert.equal(page.nodes.runChecks.textContent,"Run all in 1:00");
});

test("Run all dispatches every check before any response arrives",async()=>{
    const {promise,resolve}=Promise.withResolvers();
    const {checks}=require("../../src/monitoring/health")();
    const extra=checks.filter(check=>check.slug!=="train-history");
    const {openPage,requests}=fixture(extra,promise);
    const {nodes}=openPage();
    const run=nodes.runChecks.onclick();
    try {
        assert.equal(requests.length,checks.length);
        assert.equal(nodes.runChecks.textContent,"Stop checks");
    } finally {
        resolve();
        await run;
    }
    assert.ok(nodes.totals.textContent.includes(checks.length+" passed"));
});
