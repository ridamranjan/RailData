"use strict";

const {DatabaseSync}=require("node:sqlite");
const {existsSync,mkdirSync}=require("node:fs");
const {join,dirname}=require("node:path");
const ntesEnabled=require("../../../common/ntes-enabled");
const {liveStation}=ntesEnabled ? require("../../../common/provider/NTES/live-station")
    : require("../../../common/provider/RailTribe/live-station");

const interval=300000;
const activeFor=30*60000;

module.exports=function create(file,lookup=liveStation,now=Date.now) {
    const folder=file ? dirname(file) : join(__dirname,"../../../../database");
    const path=join(folder,ntesEnabled?"live-station.sqlite":"live-station-railtribe.sqlite");
    const boards=new Map(), pending=new Map();
    let timer,closed=false;
    function store(action) {
        if (file===":memory:") return;
        mkdirSync(folder,{recursive:true});
        const db=new DatabaseSync(path);
        try {
            db.exec("PRAGMA busy_timeout=2000; CREATE TABLE IF NOT EXISTS boards(id TEXT PRIMARY KEY,used INTEGER,fetched INTEGER,payload TEXT)");
            db.prepare("DELETE FROM boards WHERE used<=?").run(now()-activeFor);
            action(db);
        } finally {db.close();}
    }
    if (file!==":memory:" && existsSync(path)) store(db=>{
        for (const row of db.prepare("SELECT * FROM boards WHERE fetched<=?").all(now())) {
            try {
                const data=JSON.parse(row.payload);
                if (data.hours===8 && Array.isArray(data.trains) && data.count===data.trains.length)
                    boards.set(row.id,{data,used:row.used,fetched:row.fetched});
            } catch { /* Skip damaged records. */ }
        }
    });
    function prune() {
        for (const [id,b] of boards) if (b.used<=now()-activeFor && !pending.has(id)) boards.delete(id);
    }
    function due(b) {return (b.failedAt ?? b.fetched)+interval;}
    function schedule() {
        clearTimeout(timer);
        if (closed || !started) return;
        prune();
        const next=Math.min(...[...boards].filter(([id])=>!pending.has(id)).map(([,b])=>due(b)));
        if (Number.isFinite(next)) timer=setTimeout(sync,Math.max(100,next-now())).unref();
    }
    function refresh(id,station,to) {
        if (pending.has(id)) return pending.get(id);
        const task=Promise.resolve().then(()=>lookup(station,to,8)).then(({data})=>{
            const fetched=now(),used=boards.get(id)?.used ?? fetched;
            if (!closed) {
                store(db=>db.prepare("INSERT OR REPLACE INTO boards VALUES(?,?,?,?)").run(id,used,fetched,JSON.stringify(data)));
                boards.set(id,{data,fetched,used});
            }
            return {data,fetched};
        }).catch(error=>{
            const prior=boards.get(id);
            if (prior) prior.failedAt=now();
            throw error;
        }).finally(()=>{pending.delete(id);schedule();});
        pending.set(id,task);
        return task;
    }
    let started=false;
    function sync() {
        if (closed) return;
        prune();
        for (const [id,b] of boards) {
            if (pending.size>=3) break;
            if (now()>=due(b)) refresh(id,b.data.stationCode,b.data.to).catch(()=>{});
        }
        if (pending.size<3) schedule();
    }
    async function read(station,to) {
        prune();
        const id=station+":"+(to || "");
        const b=boards.get(id);
        if (b) {
            b.used=now();
            if (now()>=b.fetched && now()<b.fetched+interval) {
                store(db=>db.prepare("UPDATE boards SET used=? WHERE id=?").run(b.used,id));
                return b;
            }
        }
        return refresh(id,station,to);
    }
    read.start=()=>{started=true;sync();};
    read.sync=sync;
    read.close=()=>{closed=true;clearTimeout(timer);};
    read.status=()=>{
        prune();
        const entries=[...boards.values()];
        const nextAt=entries.length?Math.min(...entries.map(due)):null;
        const failed=entries.filter(b=>b.failedAt).length;
        return {name:"liveStation",state:pending.size?"running":failed?"partial":entries.length?"recorded":"waiting",
            count:entries.length,failed,lastAt:entries.length?Math.max(...entries.map(b=>b.fetched)):null,
            nextAt,due:!!nextAt && nextAt<=now() && !pending.size};
    };
    return read;
};
