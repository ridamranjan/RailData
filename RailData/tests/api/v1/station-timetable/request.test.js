"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {DatabaseSync} = require("node:sqlite");
const {mkdtempSync,rmSync} = require("node:fs");
const path = require("node:path");
const {tmpdir} = require("node:os");
const createServer = require("../../../../src/server");
const timetable = require("../../../../src/api/v1/station-timetable/request");

test("timetable validates station and IST date before fetching", async t=>{
    t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected request"));
    await assert.rejects(timetable("123"),{code:"INVALID_STATION_CODE"});
    for (const date of ["2026-02-30","invalid","2000-01-01"])
        await assert.rejects(timetable("ST",{date}),{code:"INVALID_DATE"});
});

test("station timetable joins Hindi rows by number, sorts terminal stops and logs one lookup", async t=>{
    const dir = mkdtempSync(path.join(tmpdir(),"rail-timetable-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const databaseFile = path.join(dir,"test.sqlite");
    const server = createServer({databaseFile});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>server.close());
    const get = globalThis.fetch;
    const url = "http://127.0.0.1:"+server.address().port+"/api/v1/station-timetable/ST";
    const hosts = new Set();
    let broken = false;
    t.mock.method(globalThis,"fetch",async (url,options)=>{
        hosts.add(new URL(url).hostname);
        if (url.includes("etrain.info")) return new Response(`<title>Surat (ST)</title><table>
            <tr data-train='{"num":"09001","name":"Other","s":"ST","d":"VR","dy":"1111111","st":"--","dt":"04:15"}'><td></td></tr>
            <tr data-train='{"num":"12345","name":"Extra","dy":"1111111","dt":"03:00"}'><td></td></tr></table>`);
        if (url.includes("GetCSRFToken")) return new Response('["key","token"]');
        if (!url.includes("TrainsAtStation")) return new Response("");
        if (broken) return new Response("<html>unavailable</html>");
        const form = new URLSearchParams(options.body);
        const hi = form.get("lan")==="hi";
        const row = (no,name,a,d)=>`<tr class="w3-round"><td><span><b>${no}</b> ${name}</span>
            <span>Surat (ST) - Virar (VR)</span><span>Memu | GEN</span>
            <div><span><b>${a}</b></span><span><b>${d}</b></span></div></td></tr>`;
        const rows = [row("09001",hi?"मेल":"MAIL","SRC","04:15"),row("19006","EXP","01:10","DST")];
        return new Response(`<table><tr><th>2 Trains scheduled at ST- SURAT on ${form.get("trainStartDate")}</th></tr>
            ${(hi?rows.reverse():rows).join("")}</table>`);
    });
    const response = await get(url);
    assert.equal(response.headers.get("X-API-Usage"),"1");
    const {data} = await response.json();
    assert.equal(data.totalTrains,2);
    assert.equal(data.trains[0].departure,null);
    assert.equal(data.trains[1].arrival,null);
    assert.equal(data.trains[1].trainNo,"09001");
    assert.equal(data.trains[1].trainNameHindi,"मेल");
    assert.equal(data.trains[1].platformNumber,null);
    assert.equal(Object.keys(data.trains[1]).length,15);
    assert.deepEqual([...hosts],["enquiry.indianrail.gov.in"]);
    const request = name=>get(url.replace("/ST","/request/"+name+"/ST"));
    hosts.clear();
    const today = new Date(Date.now()+330*60000).toISOString().slice(0,10);
    assert.deepEqual((await timetable("st",{databaseFile,date:today})).data,data);
    const sequential = await request("Sequential");
    assert.equal(sequential.headers.get("X-API-Usage"),"1");
    assert.equal((await sequential.json()).data.trains[1].runningDays,null);
    assert.equal(hosts.size,0);
    const consensus = await request("Consensus");
    assert.equal(consensus.headers.get("X-API-Usage"),"4");
    const merged = (await consensus.json()).data;
    assert.equal(merged.totalTrains,2);
    assert.equal(merged.trains[1].trainName,"MAIL");
    assert.equal(merged.trains[1].runningDays,"1111111");
    assert.ok(!hosts.has("enquiry.indianrail.gov.in"));
    broken = true;
    assert.deepEqual((await (await get(url)).json()).data,data);
    const tomorrow = new Date(Date.now()+330*60000+86400000).toISOString().slice(0,10);
    assert.equal((await get(url+"?date="+tomorrow)).status,503);
    const db = new DatabaseSync(databaseFile);
    try {
        assert.equal(db.prepare("UPDATE station_timetable SET fetched_at=? WHERE provider='ntes'")
            .run(Date.now()-86400000).changes,1);
    } finally { db.close(); }
    const fallback = await request("Sequential");
    assert.equal(fallback.headers.get("X-API-Usage"),"3");
    assert.equal(fallback.status,200);
    const failed = await request("Consensus");
    assert.equal(failed.status,503);
    assert.equal(failed.headers.get("X-API-Usage"),"4");
    assert.equal((await get(url)).status,503);
    broken = false;
    assert.deepEqual((await (await get(url)).json()).data,data);
    hosts.clear();
    assert.equal((await get(url)).status,200);
    assert.equal(hosts.size,0);
    assert.equal((await get(url+"?date=x&date=y")).status,400);
});

test("weekly provider runs alone and rejects dates",async t=>{
    const calls = [];
    t.mock.method(globalThis,"fetch",async url=>{
        calls.push(String(url));
        return new Response(`<title>Surat (ST)</title><table><tr data-train='{"num":"12940","name":"EXP","s":"JP","d":"PUNE","dy":"1001000","st":"01:10","dt":"01:15"}'><td><span>SL</span></td></tr></table>`);
    });
    const {data} = await timetable("ST",{provider:"eTrain",databaseFile:":memory:"});
    assert.equal(data.trains[0].runningDays,"0010001");
    assert.equal(data.trains[0].platformNumber,null);
    await assert.rejects(timetable("ST",{provider:"ConfirmTKT",date:"2026-12-16"}),{code:"INVALID_DATE"});
    await assert.rejects(timetable("ST",{provider:"unknown"}),{code:"BAD_REQUEST"});
    assert.deepEqual(calls,["https://etrain.info/station/ST/all"]);
});
