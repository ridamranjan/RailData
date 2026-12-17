"use strict";
const {DatabaseSync}=require("node:sqlite");
const {mkdirSync}=require("node:fs");
const {dirname,resolve}=require("node:path");
const defaultFile=resolve(__dirname,"../../../../database/coach-layout.sqlite");

function valid(provider,date,data) {
    if (!data) return false;
    if (provider==="NTES") return data.date===date && Array.isArray(data.coachPosition) &&
        data.coachPosition.length>0 && data.coachPosition.every(c=>c?.number && c.position!=null);
    const list=provider==="TrainMate"?data.sequence:data.coaches;
    return Array.isArray(list) && list.length>0 && list.length===data.coachCount &&
        list.every(c=>provider==="TrainMate"?typeof c==="string" && c.length>0:c?.number && c.position!=null);
}

module.exports=function createCache(file=defaultFile,now=Date.now) {
    const pending=new Map();
    let db,closed=false;
    function open() {
        if (db) return db;
        mkdirSync(dirname(file),{recursive:true});
        db=new DatabaseSync(file);
        db.exec(`PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS coach_layout (
                provider TEXT NOT NULL, train_no TEXT NOT NULL, journey_date TEXT NOT NULL,
                fetched_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY(provider,train_no,journey_date)
            );
            CREATE INDEX IF NOT EXISTS coach_layout_expiry ON coach_layout(expires_at)`);
        return db;
    }
    function get(provider,trainNo,date,fetchFormation) {
        const key=[provider,trainNo,provider==="NTES"?date:""];
        const id=key.join("/");
        if (pending.has(id)) return pending.get(id);
        const time=now();
        const row=open().prepare(`SELECT payload FROM coach_layout WHERE provider=? AND train_no=?
            AND journey_date=? AND fetched_at<=? AND expires_at>?`).get(...key,time,time);
        if (row) {
            let data;
            try { data=JSON.parse(row.payload); } catch { /* Refresh damaged entries. */ }
            if (valid(provider,date,data)) return Promise.resolve(data);
        }
        const task=Promise.resolve().then(fetchFormation).then(data=>{
            if (!closed && valid(provider,date,data)) {
                const fetched=now();
                const ttl=provider==="NTES"?15*60000:86400000;
                db.prepare("DELETE FROM coach_layout WHERE expires_at<=?").run(fetched);
                db.prepare(`INSERT OR REPLACE INTO coach_layout
                    (provider,train_no,journey_date,fetched_at,expires_at,payload) VALUES (?,?,?,?,?,?)`)
                    .run(...key,fetched,fetched+ttl,JSON.stringify(data));
            }
            return data;
        }).finally(()=>pending.delete(id));
        pending.set(id,task);
        return task;
    }
    return {get,close(){closed=true;db?.close();}};
};
