"use strict";
const { istInstant } = require("../common/time");

const {DatabaseSync}=require("node:sqlite");
const {join}=require("node:path");
const {existsSync}=require("node:fs");
const {setTimeout:delay}=require("node:timers/promises");
const {weeklyDirectory}=require("../common/provider/NTES/directory");
const request=require("../api/v1/train-information/request");
const {formatError,HttpError}=require("../common/error");
const consensus=require("../common/trains/consensus");

const file=join(__dirname,"../../database/train-information.sqlite");
const ntesEnabled=require("../common/ntes-enabled");
const maxWorkers=4;
const providers={schedules:[...ntesEnabled?["NTES"]:[],"RailYatri","ConfirmTKT"],erail:["eRail"]};

function hasDirectory(source=file) {
    if (!existsSync(source)) return false;
    const db=new DatabaseSync(source,{readOnly:true});
    try {
        return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='train_directory'").get()
            && db.prepare("SELECT 1 FROM train_directory LIMIT 1").get());
    } finally { db.close(); }
}

function retryDelay(value,now) {
    if (!value) return 0;
    const seconds=Number(value);
    return Math.max(0,Number.isFinite(seconds) ? seconds*1000 : (Date.parse(value)-now)||0);
}

// Each provider has its own queue. Slow or throttled providers cannot stall the others.
async function sync(name,progress,day,{databaseFile=file,fetchSchedule=request.fetchSchedule,
    now=Date.now,sleep=delay,loadDirectory=weeklyDirectory}={}) {
    if (!hasDirectory(databaseFile)) throw new Error("Run sync:trains before syncing schedules.");
    if (!existsSync(consensus.filename(databaseFile))) consensus.rebuild(databaseFile);
    const db=new DatabaseSync(databaseFile);
    try {
        db.exec("PRAGMA busy_timeout=5000");
        db.exec(`CREATE TABLE IF NOT EXISTS unavailable_schedules(
            provider TEXT, train_no TEXT, sync_day TEXT NOT NULL, PRIMARY KEY(provider,train_no))`);
        const missing=db.prepare("SELECT train_no FROM unavailable_schedules WHERE provider=? AND sync_day=?");
        const markMissing=db.prepare("INSERT OR REPLACE INTO unavailable_schedules VALUES(?,?,?)");
        const numbers=db.prepare("SELECT DISTINCT train_no FROM train_directory ORDER BY train_no").all().map(r=>r.train_no);
        const since=new Date(istInstant(day)).toISOString();
        const recent = db.prepare(
            "SELECT train_no, fetched_at FROM provider_schedules WHERE provider=? AND fetched_at>=?"
        );
        const saved=db.prepare("SELECT fetched_at FROM provider_schedules WHERE provider=? AND train_no=?");
        const status=providers[name].map(provider=>({provider,total:numbers.length,done:0,failed:0,
            reused:0,unavailable:0,pendingRetry:0,processed:0,workers:1,retries:0,perSecond:0,etaSeconds:null}));
        const started=now();
        function report() {
            const total=status.length*numbers.length;
            let done=0,failed=0;
            for (const p of status) {
                p.successful=p.done-p.reused;
                p.completed=p.done+p.unavailable+p.failed;
                done+=p.done+p.unavailable;
                failed+=p.failed;
                // A queued retry still needs one request. Reused records cost none.
                const remaining=p.total-p.completed;
                const rate=p.processed*1000/Math.max(1,now()-started);
                p.perSecond=Number(rate.toFixed(3));
                p.etaSeconds=remaining ? (rate ? Math.ceil(remaining/rate) : null) : 0;
            }
            progress(done,total,failed,status.map(p=>({...p})));
        }
        async function run(p) {
            const fresh = stamp => stamp >= since && Date.parse(stamp) <= now();
            const unavailable=new Set(missing.all(p.provider,day).map(row=>row.train_no));
            const sessions=p.provider==="NTES" ? Array.from({length:maxWorkers},()=>new Map()) : [];
            let directory;
            if (p.provider==="NTES") {
                p.directorySkipped=0;
                p.directoryStatus="loading";
                report();
                try {
                    directory=await loadDirectory();
                    if (!directory?.size) throw new Error("Empty NTES directory");
                    p.directoryStatus="ready";
                    p.directorySize=directory.size;
                } catch {
                    directory=null;
                    p.directoryStatus="fallback";
                }
            }
            const pending=[];
            const timestamps = new Map();
            for (const row of recent.iterate(p.provider, since)) timestamps.set(row.train_no, row.fetched_at);
            for (const n of numbers) {
                if (fresh(timestamps.get(n))) p.reused++;
                else if (unavailable.has(n)) p.unavailable++;
                else if (directory && !directory.has(n)) {
                    // A directory omission is not a permanent rejection. Recheck on every run.
                    p.directorySkipped++;
                    p.unavailable++;
                } else pending.push(n);
            }
            timestamps.clear();
            p.done=p.reused;
            report();
            let streak=0;
            for (let pass=0;pass<2 && pending.length;pass++) {
                const queue=pending.splice(0);
                if (pass) await sleep(3000);
                let cursor=0;
                while (cursor<queue.length) {
                    const batch=queue.slice(cursor,cursor+p.workers);
                    cursor+=batch.length;
                    let backoff=0;
                    const attempts=await Promise.allSettled(batch.map(async (number,slot)=>{
                        // Another worker or a live request may have saved this route since queue creation.
                        if (fresh(saved.get(p.provider, number)?.fetched_at)) {
                            p.done++;
                            p.reused++;
                            if (pass) p.pendingRetry--;
                            return;
                        }
                        if (pass) p.retries++;
                        try {
                            await fetchSchedule(number,p.provider,{databaseFile,timeoutMs:20000,session:sessions[slot]});
                            p.done++;
                        } catch (error) {
                            const code=error instanceof HttpError ? error.status : formatError(error).status;
                            if (!(error instanceof HttpError) && code===500) throw error;
                            if (code===404 || error.code==="INVALID_TRAIN_NUMBER") {
                                markMissing.run(p.provider,number,day);
                                p.unavailable++;
                                return;
                            }
                            const temporary=[408,425,429,500,502,503,504].includes(code);
                            if (!temporary || pass) p.failed++;
                            else {
                                pending.push(number);
                                p.pendingRetry++;
                            }
                            if ([401,403].includes(code) || error.name==="AbortError") throw error;
                            if (temporary) backoff=Math.max(backoff,code===429 ? 30000 : 1500,retryDelay(error.retryAfter,now()));
                        } finally {
                            p.processed++;
                            if (pass) p.pendingRetry--;
                        }
                    }));
                    const fatal=attempts.find(a=>a.status==="rejected");
                    if (fatal) throw fatal.reason;
                    if (backoff) {
                        p.workers=1;
                        streak=0;
                    } else if (++streak>=8) {
                        p.workers=Math.min(maxWorkers,p.workers+1);
                        streak=0;
                    }
                    p.pausedUntil=backoff ? now()+backoff : null;
                    report();
                    if (cursor<queue.length || pending.length) await sleep(Math.max(1000,backoff));
                    p.pausedUntil=null;
                }
            }
        }
        report();
        const results=await Promise.allSettled(status.map(async p=>{
            try { await run(p); }
            finally { p.workers=0; report(); }
        }));
        const error=results.find(r=>r.status==="rejected");
        if (error) throw error.reason;
        return {total:numbers.length*status.length,done:status.reduce((n,p)=>n+p.done+p.unavailable,0),
            failed:status.reduce((n,p)=>n+p.failed,0)};
    } finally { db.close(); }
}

module.exports={sync,hasDirectory,providers};
if (require.main===module) require("../refresh").cli(process.argv.includes("--erail")?"erail":"schedules")
    .catch(error=>{console.error(error.message);process.exitCode=1;});
