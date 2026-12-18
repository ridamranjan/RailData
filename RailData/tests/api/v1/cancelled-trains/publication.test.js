"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {sync}=require("../../../../src/sync/exceptions");
const {prune}=require("../../../../src/api/v1/cancelled-trains/publication");

test("resume skips clean checkpoints and reconciles stale failures covered by three saved days",async t=>{
    const db=new DatabaseSync(":memory:");
    t.after(()=>db.close());
    const dates=["2026-12-16","2026-12-17","2026-12-18"];
    const trains=new Map([["00123","First"],["00456","Second"],["00789","Third"]]);
    await sync(db,trains,{dates,check:async()=>dates.map(date=>({date,status:"scheduled"}))});
    db.exec(`UPDATE scan SET state='failed',error='offline' WHERE train_no='00456';
        UPDATE scan SET error='offline' WHERE train_no='00789';
        CREATE TEMP TRIGGER reject_rewrite BEFORE UPDATE ON scan WHEN old.train_no='00123'
        BEGIN SELECT RAISE(ABORT,'rewrote clean checkpoint'); END;`);
    const result=await sync(db,trains,{dates,check:async()=>assert.fail("unexpected lookup")});
    assert.equal(result.finished,0);
    assert.equal(db.prepare("SELECT count(*) n FROM scan WHERE state='done' AND error IS NULL").get().n,3);
});

test("new dates wait for the last retry and the 30-day boundary retains overlapping reports",async t=>{
    const db=new DatabaseSync(":memory:");
    t.after(()=>db.close());
    const dates=["2026-12-16","2026-12-17","2026-12-18"];
    const trains=new Map([["00123","First"],["00456","Second"]]);
    const check=async(no,days)=>days.map(date=>({date,status:"cancelled"}));
    await sync(db,trains,{dates,check});
    const visible=()=>db.prepare("SELECT start_date FROM published_exception_dates ORDER BY 1").all().map(r=>r.start_date);
    assert.deepEqual(visible(),dates);
    const next=[...dates.slice(1),"2026-12-19"];
    let release,started;
    const blocked=new Promise(resolve=>release=resolve);
    const waiting=new Promise(resolve=>started=resolve);
    let attempts=0;
    const running=sync(db,trains,{dates:next,sleep:async()=>{},check:async(no,days)=>{
        if (no==="00123") return check(no,days);
        if (++attempts===3) { started(); await blocked; }
        throw new Error("offline");
    }});
    await waiting;
    assert.equal(db.prepare("SELECT count(*) n FROM normalized_status WHERE start_date=?").get(next[2]).n,1);
    assert.deepEqual(visible(),dates);
    release();
    assert.equal((await running).failed,1);
    assert.deepEqual(visible(),[dates[0],...next]);
    prune(db,"2027-01-17");
    assert.deepEqual(visible(),["2026-12-18","2026-12-19"]);
    for (const table of ["scan","train_status","normalized_status","exception_runs"]) {
        assert.equal(db.prepare("SELECT count(*) n FROM "+table+" WHERE start_date<'2026-12-18'").get().n,0);
    }
});
