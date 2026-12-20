"use strict";
const {DatabaseSync}=require("node:sqlite");
const {mkdirSync,existsSync}=require("node:fs");
const {dirname,join}=require("node:path");
const {ApiError,HttpError,formatError}=require("../../../common/error");

const interval=60_000;
// Source timestamps can lag behind the polling cadence.
const maxSweepSkew=5*60_000;
const maxSnapshotAge=15*60_000;
const unavailable=()=>new ApiError("SERVICE_UNAVAILABLE");

function storage(file,reading) {
    const folder=file?dirname(file):join(__dirname,"../../../../database");
    const path=join(folder,"live-train-map.sqlite");
    if (reading && !existsSync(path)) return null;
    mkdirSync(folder,{recursive:true});
    const db=new DatabaseSync(path);
    db.exec(`PRAGMA busy_timeout=1000;
        CREATE TABLE IF NOT EXISTS snapshot (
            id INTEGER PRIMARY KEY CHECK(id=1), started INTEGER NOT NULL,
            completed INTEGER NOT NULL, payload TEXT NOT NULL
        )`);
    return db;
}

module.exports=function sync(file,fetchSnapshot,now=Date.now) {
    let cached,started=0,completed=0,nextAt=0,pending,timer,closed=false;
    let failure=null;
    const subscribers=new Set();
    function withStorage(action,reading=false) {
        if (file===":memory:") return;
        const db=storage(file,reading);
        if (!db) return;
        try { return action(db); }
        finally { db.close(); }
    }
    const row=withStorage(db=>db.prepare("SELECT * FROM snapshot WHERE id=1").get(),true);
    if (row && row.started<=now()) {
        try {
            const result=JSON.parse(row.payload);
            if (result.success && result.data.trains.length===result.data.count &&
                Number.isFinite(Date.parse(result.data.lastSweepAt))) {
                cached=result;
                started=row.started;
                completed=row.completed;
                nextAt=started+interval;
            }
        } catch { /* A damaged snapshot is replaced on the first successful sweep. */ }
    }

    function refresh() {
        if (pending || closed || now()<nextAt) return pending;
        started=now();
        nextAt=started+interval;
        let invalidSnapshot="Invalid RailJournal snapshot.";
        pending=Promise.resolve().then(fetchSnapshot).then(result=>{
            const stamp=Date.parse(result.data.lastSweepAt);
            if (!Number.isFinite(stamp)) throw unavailable();
            if (Math.abs(now()-stamp)>maxSweepSkew || (cached && stamp<Date.parse(cached.data.lastSweepAt))) {
                invalidSnapshot="RailJournal snapshot timestamp is stale or out of sequence.";
                throw unavailable();
            }
            if (closed) return;
            const finished=now();
            // Publish one complete response atomically. Only normalized station data is stored.
            withStorage(db=>db.prepare("INSERT OR REPLACE INTO snapshot(id,started,completed,payload) VALUES(1,?,?,?)")
                .run(started,finished,JSON.stringify(result)));
            cached=result;
            completed=finished;
            failure=null;
        }).catch(error=>{
            failure=error instanceof HttpError ? "RailJournal HTTP "+error.status :
                error instanceof ApiError ? invalidSnapshot :
                formatError(error).message;
        }).finally(()=>{
            pending=null;
            if (!closed) for (const notify of subscribers) notify(read.revision());
        });
        return pending;
    }

    function schedule() {
        clearTimeout(timer);
        timer=setTimeout(start,Math.max(1000,nextAt-now())).unref();
    }
    function start() {
        if (closed) return;
        refresh();
        schedule();
    }
    async function read() {
        const current=refresh();
        const age=()=>now()-Date.parse(cached?.data.lastSweepAt);
        if ((!cached || age()>maxSnapshotAge) && current) await current;
        if (!cached || age()>maxSnapshotAge || closed) throw unavailable();
        if (!failure && age()<=maxSweepSkew) return cached;
        return {...cached,data:{...cached.data,stale:true}};
    }
    // The upstream sweep timestamp can repeat even when station data changes.
    read.revision=()=>failure ? "failed-"+started : String(completed);
    read.subscribe=notify=>{
        subscribers.add(notify);
        return ()=>subscribers.delete(notify);
    };
    read.start=start;
    read.status=()=>({name:"liveMap",state:pending?"running":failure?"failed":cached?"recorded":"waiting",
        failure,retryAt:failure && !pending ? nextAt : null,
        due:!pending && now()>=nextAt,nextAt:nextAt || now(),lastAt:completed || null,
        count:cached?.data.count ?? null,lastSweepAt:cached?.data.lastSweepAt ?? null});
    read.close=()=>{closed=true;subscribers.clear();clearTimeout(timer);};
    return read;
};
