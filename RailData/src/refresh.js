"use strict";
const {DatabaseSync} = require("node:sqlite");
const {existsSync,mkdirSync} = require("node:fs");
const {join} = require("node:path");
const folder = join(__dirname,"../database");
const jobs = {
    exceptions:()=>require("./sync-exceptions").main(),
    trains:()=>require("./sync-trains").sync(),
    amenities:()=>require("./sync-amenities").sync()
};
const today = (ms=Date.now())=>new Date(ms+330*60000).toISOString().slice(0,10);

function nextDate(name,day) {
    const date = new Date(day);
    if (name==="amenities") {
        const target = date.getUTCDate();
        date.setUTCMonth(date.getUTCMonth()+2,0);
        date.setUTCDate(Math.min(target,date.getUTCDate()));
    } else date.setUTCDate(date.getUTCDate()+(name==="trains"?7:1));
    return date.toISOString().slice(0,10);
}

function query(dir,file,sql) {
    const path = join(dir,file+".sqlite");
    if (!existsSync(path)) return [];
    const db = new DatabaseSync(path,{readOnly:true});
    try {
        db.exec("PRAGMA busy_timeout=3000");
        return db.prepare(sql).all();
    } catch (error) {
        if (/no such table/.test(error.message)) return [];
        throw error;
    } finally { db.close(); }
}

function previous(dir,name) {
    if (name==="exceptions") return query(dir,"ntes-exceptions","SELECT max(start_date) day FROM scan") [0]?.day;
    const stamp = name==="amenities"
        ? query(dir,"station-amenities","SELECT max(checked) stamp FROM station_sync")[0]?.stamp
        : query(dir,"train-information","SELECT updated_at stamp FROM train_directory WHERE provider='IndianRailways' GROUP BY updated_at HAVING count(*)>1 ORDER BY updated_at DESC LIMIT 1")[0]?.stamp;
    if (stamp) return today(typeof stamp==="number"?stamp:Date.parse(stamp));
}

function manager(dir=folder,tasks=jobs,clock=today) {
    mkdirSync(dir,{recursive:true});
    const db = new DatabaseSync(join(dir,"sync-history.sqlite"));
    db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS runs(name TEXT PRIMARY KEY,day TEXT,state TEXT,pid INTEGER)");
    const get = db.prepare("SELECT * FROM runs WHERE name=?");
    const put = db.prepare("INSERT OR REPLACE INTO runs VALUES(?,?,?,?)");
    const names = Object.keys(tasks);
    for (const name of names) {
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
        return {name,last:row.day,state:row.state,next,due:row.state!=="running" && (!next || clock()>=next)};
    }
    function run(name) {
        const day = clock();
        db.exec("BEGIN IMMEDIATE");
        try {
            if (!status(name).due) {
                db.exec("ROLLBACK");
                return null;
            }
            put.run(name,day,"running",process.pid);
            db.exec("COMMIT");
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
        return Promise.resolve().then(tasks[name]).then(result=>{
            put.run(name,day,result?.failed?"partial":"done",null);
            return result;
        }).catch(error=>{
            put.run(name,day,"failed",null);
            throw error;
        });
    }
    return {run,close:()=>db.close(),snapshot:()=>({
        today:clock(),jobs:names.map(status),
        dates:query(dir,"ntes-exceptions","SELECT DISTINCT start_date FROM normalized_status ORDER BY start_date").map(r=>r.start_date)
    })};
}

async function cli(name) {
    const store=manager();
    try {
        const work=store.run(name);
        if (!work) console.log("Already run. Next eligible date (IST)",store.snapshot().jobs.find(j=>j.name===name).next);
        else if ((await work)?.failed) process.exitCode=1;
    } finally { store.close(); }
}

module.exports={manager,cli,nextDate,today};
