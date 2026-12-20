"use strict";
const { istDate, istInstant } = require("./common/time");
const {DatabaseSync} = require("node:sqlite");
const {existsSync,mkdirSync} = require("node:fs");
const {join} = require("node:path");
const folder = join(__dirname,"../database");
const scheduleJob=name=>name==="schedules" || name==="erail";
const ntesEnabled=require("./common/ntes-enabled");
const jobs = {
    exceptions:()=>require("./sync/exceptions").main(),
    timetable:(progress,day)=>require("./sync/timetable").sync(progress,day),
    trains:progress=>require("./sync/trains").sync(progress),
    schedules:(progress,day)=>require("./sync/schedules").sync("schedules",progress,day),
    erail:(progress,day)=>require("./sync/schedules").sync("erail",progress,day),
    amenities:progress=>require("./sync/amenities").sync(progress)
};
const today = ms => istDate(ms);

function nextDate(name,day) {
    const date = new Date(day);
    if (name==="amenities" || name==="trains" || name==="erail") {
        const target = date.getUTCDate();
        date.setUTCMonth(date.getUTCMonth()+2,0);
        date.setUTCDate(Math.min(target,date.getUTCDate()));
    } else date.setUTCDate(date.getUTCDate()+(name==="schedules"?7:1));
    return date.toISOString().slice(0,10);
}

function query(dir,file,sql,...params) {
    const path = join(dir,file+".sqlite");
    if (!existsSync(path)) return [];
    const db = new DatabaseSync(path,{readOnly:true});
    try {
        db.exec("PRAGMA busy_timeout=3000");
        return db.prepare(sql).all(...params);
    } catch (error) {
        if (/no such table/.test(error.message)) return [];
        throw error;
    } finally { db.close(); }
}

function previous(dir,name) {
    if (name==="timetable" || scheduleJob(name)) return null;
    if (name==="exceptions") return query(dir,"ntes-exceptions","SELECT max(start_date) day FROM scan") [0]?.day;
    const stamp = name==="amenities"
        ? query(dir,"station-amenities","SELECT max(checked) stamp FROM station_sync")[0]?.stamp
        : query(dir,"train-information","SELECT updated_at stamp FROM train_directory WHERE provider='IndianRailways' GROUP BY updated_at HAVING count(*)>1 ORDER BY updated_at DESC LIMIT 1")[0]?.stamp;
    if (stamp) return today(typeof stamp==="number"?stamp:Date.parse(stamp));
}

function manager(dir=folder,tasks=jobs,clock=today,now=Date.now) {
    mkdirSync(dir,{recursive:true});
    const db = new DatabaseSync(join(dir,"sync-history.sqlite"));
    db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS runs(name TEXT PRIMARY KEY,day TEXT,state TEXT,pid INTEGER)");
    db.exec("CREATE TABLE IF NOT EXISTS progress(name TEXT PRIMARY KEY,day TEXT,done INTEGER,total INTEGER,failed INTEGER,retries INTEGER,retry_at INTEGER)");
    db.exec("CREATE TABLE IF NOT EXISTS timetable_clock(id INTEGER PRIMARY KEY, started INTEGER)");
    db.exec("CREATE TABLE IF NOT EXISTS train_clock(id INTEGER PRIMARY KEY, started INTEGER)");
    const trainStart=db.prepare("SELECT started FROM train_clock WHERE id=1");
    let initialSample;
    const started=db.prepare("SELECT started FROM timetable_clock WHERE id=1");
    const getProgress=db.prepare("SELECT * FROM progress WHERE name=? AND day=?");
    const saveProgress=db.prepare("UPDATE progress SET done=?,total=?,failed=? WHERE name=? AND day=?");
    const retryDelays=[60000,300000];
    const get = db.prepare("SELECT * FROM runs WHERE name=?");
    const put = db.prepare("INSERT OR REPLACE INTO runs VALUES(?,?,?,?)");
    db.exec("CREATE TABLE IF NOT EXISTS schedule_status(name TEXT PRIMARY KEY,registered TEXT,providers TEXT)");
    const details=db.prepare("SELECT registered,providers FROM schedule_status WHERE name=?");
    const names = Object.keys(tasks);
    for (const name of names) {
        if (scheduleJob(name)) db.prepare("INSERT OR IGNORE INTO schedule_status VALUES(?,?,NULL)").run(name,clock());
        if (get.get(name)) continue;
        const day = previous(dir,name);
        db.prepare("INSERT OR IGNORE INTO runs VALUES(?,?,?,NULL)").run(name,day||null,day?"recorded":"new");
    }
    function status(name) {
        const row = get.get(name);
        const next = row.day ? nextDate(name,row.day) : null;
        if (row.state==="running") {
            try { process.kill(row.pid,0); }
            catch (error) { if (error.code==="ESRCH") row.state="interrupted"; }
        }
        const saved=getProgress.get(name,row.day);
        const job={name,last:row.day,state:row.state,next,due:row.state!=="running" &&
            (!next || clock()>=next || row.state==="interrupted" && name!=="exceptions")};
        if (tasks===jobs && !ntesEnabled && name==="exceptions") {
            return {...job,state:"disabled",due:false};
        }
        if (name==="timetable") {
            if (tasks===jobs) job.provider=require("./sync/timetable").defaultProvider;
            job.nextAt=next ? istInstant(next) : null;
        }
        if (scheduleJob(name)) {
            const extra=details.get(name);
            job.providers=JSON.parse(extra.providers||"null") ?? require("./sync/schedules").providers[name].map(provider=>({provider}));
            if (!next) job.firstAuto=nextDate("timetable",extra.registered);
        }
        // Read checkpoints directly so runs launched by another process remain visible.
        const counts=name==="exceptions" ? query(dir,"ntes-exceptions",
            "SELECT count(*) total,sum(state='done') done,sum(state='failed') failed FROM scan WHERE start_date=?",row.day)[0] : saved;
        if (counts?.total) {
            const {done,total,failed}=counts;
            job.progress={done,total,failed,pending:total-done-failed,percent:Math.floor(done*10000/total)/100};
        }
        if (job.providers && job.progress && job.providers.every(p=>p.processed!=null)) {
            const sum=key=>job.providers.reduce((n,p)=>n+p[key],0);
            for (const key of ["successful","reused","unavailable","pendingRetry","processed","completed"])
                job.progress[key]=sum(key);
            job.progress.percent=Math.floor(job.progress.completed*10000/job.progress.total)/100;
        }
        if (job.providers && job.progress && row.state==="running") {
            const active=job.providers.filter(p=>p.workers);
            Object.assign(job.progress,{
                workers:active.reduce((n,p)=>n+p.workers,0),
                perSecond:Number(active.reduce((n,p)=>n+p.perSecond,0).toFixed(3)),
                etaSeconds:active.some(p=>p.etaSeconds==null)?null:Math.max(0,...active.map(p=>p.etaSeconds))
            });
        }
        if (["timetable","trains"].includes(name) && row.state==="running" && job.progress) {
            const p=job.progress;
            const processed=p.done+p.failed;
            const stamp=(name==="trains" ? trainStart : started).get()?.started;
            // For a train scan already underway at upgrade, measure from the first observed checkpoint.
            if (name==="trains" && stamp==null) initialSample ??= {time:now(),processed};
            const baseline=stamp==null && name==="trains" ? initialSample : {time:stamp,processed:0};
            const elapsed=now()-baseline.time;
            const rate=elapsed>0 ? Math.max(0,processed-baseline.processed)*1000/elapsed : 0;
            Object.assign(p,{workers:name==="trains"?require("./sync/trains").workerCount:3,
                perSecond:Number(rate.toFixed(2)),etaSeconds:rate ? Math.ceil(p.pending/rate) : null});
        }
        if (name==="exceptions" && row.state==="running" && job.progress) {
            const speed=query(dir,"ntes-exceptions","SELECT * FROM scan_speed WHERE start_date=?",row.day)[0];
            if (speed && now()-speed.updated<15000) {
                const rate=speed.rate;
                Object.assign(job.progress,{workers:speed.workers,perSecond:Number(rate.toFixed(2)),
                    etaSeconds:rate>0 ? Math.ceil(speed.remaining/rate) : null,pausedUntil:speed.paused_until});
            }
        }
        if (saved?.retries) job.retries=saved.retries;
        if (saved?.retry_at && row.state!=="running") job.retryAt=saved.retry_at;
        return job;
    }
    // Jobs persist their final status asynchronously, even after the HTTP listener closes.
    let active = 0;
    let closing = false;
    function close() {
        closing = true;
        if (!active) db.close();
    }

    function run(name,recover=false,backfill=false,automatic=false) {
        if (tasks===jobs && !ntesEnabled && name==="exceptions") return null;
        if (tasks===jobs && name==="timetable" && !require("./common/stations/database").search("",1).length) {
            return null;
        }
        let day = clock();
        db.exec("BEGIN IMMEDIATE");
        try {
            const job=status(name);
            if (scheduleJob(name)) {
                if (automatic && job.firstAuto && day<job.firstAuto ||
                    tasks===jobs && job.due && !require("./sync/schedules").hasDirectory()) {
                    db.exec("ROLLBACK");
                    return null;
                }
                if (job.due) db.prepare("UPDATE schedule_status SET providers=NULL WHERE name=?").run(name);
            }
            // Keep the original checkpoint window for interrupted weekly and monthly imports.
            if (job.state==="interrupted" && name!=="timetable" && name!=="exceptions") day=job.last;
            const retries=job.retries||0;
            if (backfill) {
                // Upgrade a previously imported name-only directory without moving its monthly deadline.
                if (name!=="trains" || job.state!=="recorded" || job.due) {
                    db.exec("ROLLBACK");
                    return null;
                }
                day=job.last;
            } else if (recover) {
                if (name!=="exceptions" || job.last!==day || !["interrupted","partial","failed"].includes(job.state)
                    || job.state!=="interrupted" && (retries>=retryDelays.length || job.retryAt>now())) {
                    db.exec("ROLLBACK");
                    return null;
                }
                if (!job.retryAt && job.state!=="interrupted") {
                    db.prepare("INSERT OR REPLACE INTO progress VALUES(?,?,0,0,0,?,?)").run(name,day,retries,now()+retryDelays[retries]);
                    db.exec("COMMIT");
                    return null;
                }
            } else if (!job.due) {
                db.exec("ROLLBACK");
                return null;
            }
            if (name==="timetable") {
                db.prepare("INSERT OR REPLACE INTO timetable_clock VALUES(1,?)").run(now());
            }
            const retryCount=recover ? retries+Number(job.state!=="interrupted") : 0;
            db.prepare("INSERT OR REPLACE INTO progress VALUES(?,?,0,0,0,?,NULL)").run(name,day,retryCount);
            if (name==="trains") db.prepare("INSERT OR REPLACE INTO train_clock VALUES(1,?)").run(now());
            put.run(name,day,"running",process.pid);
            db.exec("COMMIT");
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
        const progress=(done,total,failed=0,providers)=>{
            saveProgress.run(done,total,failed,name,day);
            if (providers) db.prepare("UPDATE schedule_status SET providers=? WHERE name=?").run(JSON.stringify(providers),name);
        };
        active++;
        return Promise.resolve().then(()=>backfill ? require("./sync/trains").enrich(progress,join(dir,"train-information.sqlite")) : tasks[name](progress,day)).then(result=>{
            put.run(name,day,result?.failed?"partial":"done",null);
            return result;
        }).catch(error=>{
            put.run(name,day,"failed",null);
            throw error;
        }).finally(() => {
            active--;
            if (closing && !active) db.close();
        });
    }
    return {run,autoSchedule:name=>run(name,false,false,true),backfillTrains:()=>run("trains",false,true),recover:()=>run("exceptions",true),close,snapshot:()=>({
        today:clock(),jobs:names.map(status),
        dates:query(dir,"ntes-exceptions","SELECT start_date FROM published_exception_dates ORDER BY start_date").map(r=>r.start_date)
    })};
}

async function cli(name) {
    const store=manager();
    try {
        const work=store.run(name);
        if (!work) {
            const job=store.snapshot().jobs.find(j=>j.name===name);
            if (scheduleJob(name) && job.due) throw new Error("Populate the directory with npm run sync:trains first.");
            if (name==="timetable" && job.due) throw new Error("Populate the directory with npm run sync:amenities first.");
            console.log("Already run. Next eligible (IST)",job.nextAt ? new Date(job.nextAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}) : job.next);
        }
        else if ((await work)?.failed) process.exitCode=1;
    } finally { store.close(); }
}

module.exports={manager,cli,nextDate,today};
