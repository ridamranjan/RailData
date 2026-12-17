"use strict";
const {DatabaseSync} = require("node:sqlite");
const {join,dirname} = require("node:path");
const {mkdirSync} = require("node:fs");
const {setTimeout:wait} = require("node:timers/promises");
const fetchData = require("./common/fetch");
const {lookup} = require("./common/provider/NTES/exceptions");

function windowDates(now=Date.now()) {
    return [0,1,2].map(i=>new Date(now+330*60000+i*86400000).toISOString().slice(0,10));
}

async function directory() {
    const js = await fetchData("https://enquiry.indianrail.gov.in/mntes/javascripts/train_data.js",{responseType:"text"});
    const entries = JSON.parse(js.slice(js.indexOf("["),js.lastIndexOf("]")+1));
    if (!entries.length || entries.some(e=>!/^\d{5}-/.test(e))) throw new Error("Unexpected NTES directory");
    return new Map(entries.map(e=>[e.slice(0,5),e.slice(6).trim()]));
}

async function sync(db,trains,{dates=windowDates(),check=lookup,sleep=wait}={}) {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;"+
        "CREATE TABLE IF NOT EXISTS scan(start_date TEXT,train_no TEXT,name TEXT,state TEXT,attempts INTEGER DEFAULT 0,error TEXT,PRIMARY KEY(start_date,train_no));"+
        "CREATE TABLE IF NOT EXISTS train_status(train_no TEXT,start_date TEXT,train_name TEXT,source TEXT,destination TEXT,running_days TEXT,status TEXT,foreground TEXT,background TEXT,message TEXT,checked_at TEXT,PRIMARY KEY(train_no,start_date))");
    const store = require("./api/v1/cancelled-trains/database").prepare(db);
    const start = dates[0];
    const publication = require("./api/v1/cancelled-trains/publication");
    publication.setup(db);
    publication.prune(db,start);
    const enqueue = db.prepare("INSERT OR IGNORE INTO scan(start_date,train_no,name,state) VALUES(?,?,?,'pending')");
    const save = db.prepare("INSERT OR IGNORE INTO train_status VALUES(?,?,?,?,?,?,?,?,?,?,?)");
    const update = db.prepare("UPDATE scan SET state=?,error=?,attempts=attempts+1 WHERE start_date=? AND train_no=?");
    db.exec("BEGIN IMMEDIATE");
    db.prepare("INSERT OR IGNORE INTO exception_runs(start_date) VALUES(?)").run(start);
    for (const [no,name] of trains) enqueue.run(start,no,name);
    db.prepare("UPDATE scan SET state='done',error=NULL WHERE start_date=? AND (SELECT count(*) FROM train_status t WHERE t.train_no=scan.train_no AND t.start_date IN (?,?,?))=3").run(start,...dates);
    db.exec("COMMIT");
    const queue = db.prepare("SELECT train_no,name FROM scan WHERE start_date=? AND state!='done' ORDER BY attempts,train_no").all(start);
    console.log(dates.join(", "),queue.length,"remaining");
    const pace=require("./common/trains/scan-pacing")();
    db.exec("CREATE TABLE IF NOT EXISTS scan_speed(start_date TEXT PRIMARY KEY,updated INTEGER,workers INTEGER,rate REAL,paused_until INTEGER,remaining INTEGER)");
    const speed=db.prepare("INSERT OR REPLACE INTO scan_speed VALUES(?,?,?,?,?,?)");
    let cursor=0,finished=0,failed=0,active=0,consecutiveFailures=0;
    function heartbeat() {
        const {time,limit,rate,pauseUntil}=pace.snapshot();
        speed.run(start,time,limit,rate,pauseUntil,queue.length-finished);
    }
    async function worker() {
        while (cursor<queue.length) {
            const {train_no:no,name} = queue[cursor++];
            let rows;
            for (let attempt=0;attempt<3;attempt++) {
                for (;;) {
                    const {time,limit,pauseUntil}=pace.snapshot();
                    if (time>=pauseUntil && active<limit) break;
                    await wait(pauseUntil ? Math.min(1000,pauseUntil-time) : 100);
                }
                const signal=pace.signal;
                const before=Date.now();
                active++;
                let failure;
                try {
                    rows = await check(no,dates,signal);
                } catch (err) {
                    failure=err;
                } finally { active--; }
                pace.tick();
                if (signal.aborted) {
                    rows=undefined;
                    attempt--;
                    continue;
                }
                if (failure) {
                    const err=failure;
                    const delay=Number.isFinite(Number(err.retryAfter)) ? Number(err.retryAfter)*1000 : Date.parse(err.retryAfter)-Date.now();
                    pace.failure(err.status,Math.max(0,delay||0));
                    update.run("failed",String(err.status??err.code??err.name),start,no);
                    if (attempt<2) await sleep(1000*2**attempt);
                    continue;
                }
                pace.success(Date.now()-before);
                const timestamp = new Date().toISOString();
                db.exec("BEGIN IMMEDIATE");
                try {
                    for (const row of rows) save.run(no,row.date,row.trainName||name,row.source??null,
                        row.destination??null,row.runningDays??null,row.status,row.foreground??null,
                        row.background??null,row.message??null,timestamp);
                    for (const row of rows) store(no,row.date);
                    update.run("done",null,start,no);
                    db.exec("COMMIT");
                } catch (err) {
                    db.exec("ROLLBACK");
                    throw err;
                }
                break;
            }
            if (rows) consecutiveFailures=0;
            else {
                failed++;
                if (++consecutiveFailures>=12) {
                    consecutiveFailures=0;
                    pace.failure(429);
                }
            }
            if (++finished%100===0) console.log(finished,"of",queue.length,"failed",failed);
        }
    }
    heartbeat();
    const timer=setInterval(heartbeat,2000);
    try {
        const results=await Promise.allSettled(Array.from({length:8},worker));
        const error=results.find(r=>r.status==="rejected");
        if (error) throw error.reason;
    } finally {
        clearInterval(timer);
        heartbeat();
    }
    db.prepare("UPDATE exception_runs SET finished_at=? WHERE start_date=?").run(new Date().toISOString(),start);
    return {finished,failed};
}

async function main() {
    const dates=windowDates();

    const file=join(__dirname,"../database/ntes-exceptions.sqlite");
    mkdirSync(dirname(file),{recursive:true});
    const db=new DatabaseSync(file);
    try {
        const existing=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scan'").get()
            && db.prepare("SELECT 1 FROM scan WHERE start_date=? LIMIT 1").get(dates[0]);
        const result=await sync(db,existing ? new Map() : await directory(),{dates});
        console.log(result);
        return result;
    } finally { db.close(); }
}
module.exports={windowDates,sync,main};
if (require.main===module) require("./refresh").cli("exceptions").catch(error=>{console.error(error.message);process.exitCode=1;});
