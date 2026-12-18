"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {DatabaseSync} = require("node:sqlite");
const {parse} = require("../../src/common/provider/NTES/exceptions");
const {windowDates,sync} = require("../../src/sync/exceptions");

test("NTES start calendar recognizes all seven colors and missing dates",()=>{
    const colors = ["#bfbfbf","white/red","green/yellow","yellow/red","white/orange","white/blue","green"];
    const cells = colors.map((pair,i)=>{
        const [color,bg] = pair.split("/");
        return '<td><font color="'+color+'" style="'+(bg?'background: '+bg+';':'')+'">'+(i+1)+'</font></td>';
    });
    const html = '<h4>00123 - TEST</h4>A - B<br>Days of Run : <b>Tue</b> <table><tr><th>Jan-2027</th></tr><tr>'+cells.join("")+'</tr></table>';
    const dates = Array.from({length:8},(_,i)=>"2027-01-0"+(i+1));
    const rows = parse(html,"00123",dates);
    assert.deepEqual(rows.map(r=>r.status),["not_running_or_past","cancelled","new_source","new_destination","diverted","rescheduled","scheduled","date_not_listed"]);
    assert.throws(()=>parse(html,"00124",dates));
    assert.throws(()=>parse("Server unavailable","00123",dates));
});

test("IST rollover, retry, checkpoint and resume preserve train numbers",async t=>{
    const db=new DatabaseSync(":memory:");
    t.after(()=>db.close());
    const dates=windowDates(Date.parse("2026-12-30T19:00:00Z"));
    assert.deepEqual(dates,["2026-12-31","2027-01-01","2027-01-02"]);
    const trains=new Map([["00123","Test"],["00234","Test 2"]]);
    let calls=0;
    const options={dates,sleep:async()=>{},check:async no=>{
        calls++;
        if (no==="00234" && calls<=4) throw new Error("offline");
        return parse("No Exceptional Details found for train "+no+" !!!",no,dates);
    }};
    assert.equal((await sync(db,trains,options)).failed,1);
    assert.equal((await sync(db,trains,options)).finished,1);
    assert.equal((await sync(db,trains,options)).finished,0);
    assert.equal(calls,5);
    assert.equal(db.prepare("SELECT count(*) n FROM train_status WHERE train_no='00123' AND status='no_exception_details'").get().n,3);
    assert.equal(db.prepare("SELECT count(*) n FROM train_status").get().n,6);
});
