"use strict";

const {DatabaseSync}=require("node:sqlite");
const {join}=require("node:path");
const {existsSync}=require("node:fs");
const {setTimeout:delay}=require("node:timers/promises");
const request=require("./api/v1/train-information/request");
const {formatError,HttpError}=require("./common/error");
const consensus=require("./common/trains/consensus");

const file=join(__dirname,"../database/train-information.sqlite");
const providers={schedules:["NTES","RailYatri","ConfirmTKT"],erail:["eRail"]};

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
    now=Date.now,sleep=delay}={}) {
    if (!hasDirectory(databaseFile)) throw new Error("Run sync:trains before syncing schedules.");
    if (!existsSync(consensus.filename(databaseFile))) consensus.rebuild(databaseFile);
    const db=new DatabaseSync(databaseFile,{readOnly:true});
    try {
        db.exec("PRAGMA busy_timeout=5000");
        const numbers=db.prepare("SELECT DISTINCT train_no FROM train_directory ORDER BY train_no").all().map(r=>r.train_no);
        const since=new Date(day+"T00:00:00+05:30").toISOString();
        const saved=db.prepare("SELECT fetched_at FROM provider_schedules WHERE provider=? AND train_no=?");
        const status=providers[name].map(provider=>({provider,total:numbers.length,done:0,failed:0,
            reused:0,workers:1,retries:0,perSecond:0,etaSeconds:null}));
        const started=now();
        function report() {
            const total=status.length*numbers.length;
            let done=0,failed=0;
            for (const p of status) {
                done+=p.done;
                failed+=p.failed;
                const completed=p.done+p.failed-p.reused;
                const remaining=p.total-p.done-p.failed;
                const rate=completed*1000/Math.max(1,now()-started);
                p.perSecond=Number(rate.toFixed(3));
                p.etaSeconds=remaining ? (rate ? Math.ceil(remaining/rate) : null) : 0;
            }
            progress(done,total,failed,status.map(p=>({...p})));
        }
        async function run(p) {
            const fresh=number=>{
                const stamp=saved.get(p.provider,number)?.fetched_at;
                return stamp>=since && Date.parse(stamp)<=now();
            };
            const pending=numbers.filter(n=>!fresh(n));
            p.done=p.reused=numbers.length-pending.length;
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
                    const attempts=await Promise.allSettled(batch.map(async number=>{
                        if (fresh(number)) { p.done++; p.reused++; return; }
                        if (pass) p.retries++;
                        try {
                            await fetchSchedule(number,p.provider,{databaseFile,timeoutMs:20000});
                            p.done++;
                        } catch (error) {
                            const code=error instanceof HttpError ? error.status : formatError(error).status;
                            if (!(error instanceof HttpError) && code===500) throw error;
                            if (pass || [400,401,403,404].includes(code)) p.failed++;
                            else pending.push(number);
                            backoff=Math.max(backoff,code===429 ? 30000 : 1500,retryDelay(error.retryAfter,now()));
                            if ([401,403].includes(code)) throw error;
                        }
                    }));
                    const fatal=attempts.find(a=>a.status==="rejected");
                    if (fatal) throw fatal.reason;
                    if (backoff) {
                        p.workers=1;
                        streak=0;
                    } else if (++streak>=8) {
                        p.workers=Math.min(3,p.workers+1);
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
        return {total:numbers.length*status.length,done:status.reduce((n,p)=>n+p.done,0),
            failed:status.reduce((n,p)=>n+p.failed,0)};
    } finally { db.close(); }
}

module.exports={sync,hasDirectory,providers};
if (require.main===module) require("./refresh").cli(process.argv.includes("--erail")?"erail":"schedules")
    .catch(error=>{console.error(error.message);process.exitCode=1;});
