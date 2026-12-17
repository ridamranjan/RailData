"use strict";
const {DatabaseSync}=require("node:sqlite");
const {mkdirSync}=require("node:fs");
const {dirname,resolve}=require("node:path");

const defaultFile=resolve(__dirname,"../../database/reservations.sqlite");

function lifetime(kind,query,data) {
    const tatkal=["TQ","PT"].includes(query.quota);
    if (kind==="availability" || kind==="reservation-route") return tatkal?15000:60000;
    // Prefer the shortest applicable lifetime when multiple charges apply.
    if (query.quota==="PT" || data.breakdown?.dynamicFare>0 || data.fareType==="dynamic") return 300000;
    if (tatkal || data.breakdown?.tatkalFare>0 || data.fareType==="tatkal") return 900000;
    return 86400000;
}

module.exports=function createCache(file=defaultFile,now=Date.now) {
    const pending=new Map();
    let db,closed=false;
    function open() {
        if (db) return;
        mkdirSync(dirname(file),{recursive:true});
        db=new DatabaseSync(file);
        db.exec(`PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS reservation_cache (
                cache_key TEXT PRIMARY KEY, fetched_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL, payload TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS reservation_expiry ON reservation_cache(expires_at)`);
    }

    async function get(kind,provider,query,lookup,signal,policy) {
        signal?.throwIfAborted();
        const key=JSON.stringify([kind,provider,query]);
        let job=pending.get(key);
        if (!job) {
            open();
            const time=now();
            let previous;
            const row=db.prepare("SELECT payload,fetched_at,expires_at FROM reservation_cache WHERE cache_key=? AND fetched_at<=? AND expires_at>?").get(key,time,time);
            if (row) {
                let result;
                try { result=JSON.parse(row.payload); } catch { /* Refresh damaged entries. */ }
                if (result?.success===true && (kind==="fare"?Number.isFinite(result.data?.totalFare):
                    kind==="chart"?result.data?.partial===false && Array.isArray(result.data.coaches) &&
                        Array.isArray(result.data.coachDetails) && Array.isArray(result.data.vacancies):
                    kind==="reservation-route"?Array.isArray(result.data?.stops):Array.isArray(result.data?.availability))) {
                    if (!policy?.refresh(result.data,query,row.fetched_at,time)) return result;
                    previous={result,expires:row.expires_at};
                }
            }

            const controller=new AbortController();
            job={controller,clients:0};
            pending.set(key,job);
            job.promise=Promise.resolve().then(()=>lookup(controller.signal)).then(result=>{
                if (result?.data?.partial && previous?.expires>now()) return previous.result;
                if (!closed && !controller.signal.aborted && result?.success && result.data && !result.data.partial) {
                    const fetched=now();
                    const expires=policy?policy.expiresAt(result.data):fetched+lifetime(kind,query,result.data);
                    if (!(expires>fetched)) return result;
                    db.prepare("DELETE FROM reservation_cache WHERE expires_at<=?").run(fetched);
                    db.prepare("INSERT OR REPLACE INTO reservation_cache(cache_key,fetched_at,expires_at,payload) VALUES(?,?,?,?)")
                        .run(key,fetched,expires,JSON.stringify(result));
                }
                return result;
            },error=>{
                if (!controller.signal.aborted && previous?.expires>now()) return previous.result;
                throw error;
            }).finally(()=>{
                if (pending.get(key)===job) pending.delete(key);
            });
        }

        // A disconnected client must not cancel another client's provider request.
        job.clients++;
        function release() {
            if (--job.clients===0 && pending.get(key)===job) {
                pending.delete(key);
                job.controller.abort();
            }
        }
        signal?.addEventListener("abort",release,{once:true});
        try { return await job.promise; }
        finally {
            signal?.removeEventListener("abort",release);
            if (!signal?.aborted) release();
        }
    }

    return {get,close(){
        closed=true;
        for (const job of pending.values()) job.controller.abort();
        pending.clear();
        db?.close();
    }};
};
