"use strict";

const {DatabaseSync}=require("node:sqlite");
const {existsSync}=require("node:fs");
const {join}=require("node:path");
const {defaultFile}=require("../../../common/stations/database");
const schedules=join(__dirname,"../../../../database/train-information.sqlite");

function valid(latitude,longitude) {
    return Number.isFinite(latitude) && Number.isFinite(longitude) &&
        Math.abs(latitude)<=90 && Math.abs(longitude)<=180 && latitude!==0 && longitude!==0;
}

// Only import newly saved routes. Equal timestamps may belong to different trains.
function update(db,file) {
    if (!existsSync(file)) return;
    const source=new DatabaseSync(file,{readOnly:true});
    try {
        source.exec("PRAGMA busy_timeout=3000");
        if (!source.prepare("SELECT 1 FROM sqlite_master WHERE name='train_information'").get()) return;
        const since=db.prepare("SELECT checked FROM station_location_sync WHERE id=1").get()?.checked ?? "";
        const now=new Date().toISOString();
        const routes=source.prepare(`SELECT fetched_at,payload FROM train_information
            WHERE fetched_at>=? AND fetched_at<=? ORDER BY fetched_at`);
        const save=db.prepare(`INSERT INTO station_locations(code,latitude,longitude,fetched_at) VALUES(?,?,?,?)
            ON CONFLICT(code) DO UPDATE SET latitude=excluded.latitude,longitude=excluded.longitude,
            fetched_at=excluded.fetched_at WHERE excluded.fetched_at>station_locations.fetched_at`);
        let latest=since;
        db.exec("BEGIN IMMEDIATE");
        try {
            for (const {fetched_at,payload} of routes.iterate(since,now)) {
                if (!Number.isFinite(Date.parse(fetched_at))) continue;
                latest=fetched_at;
                let record;
                try { record=JSON.parse(payload); } catch { continue; }
                if (!record?.success || !Array.isArray(record.data?.route)) continue;
                for (const stop of record.data.route) {
                    const {latitude,longitude}=stop?.coordinates ?? {};
                    if (valid(latitude,longitude) && /^[A-Z][A-Z0-9]{0,4}$/.test(stop?.stnCode))
                        save.run(stop.stnCode,latitude,longitude,fetched_at);
                }
            }
            if (latest>since) db.prepare("INSERT OR REPLACE INTO station_location_sync VALUES(1,?)").run(latest);
            db.exec("COMMIT");
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
    } finally { source.close(); }
}

module.exports=function coordinates(code,{databaseFile=defaultFile,trainDatabaseFile}={}) {
    const db=new DatabaseSync(databaseFile);
    try {
        db.exec(`PRAGMA busy_timeout=3000;
            CREATE TABLE IF NOT EXISTS station_locations(
                code TEXT PRIMARY KEY,latitude REAL NOT NULL,longitude REAL NOT NULL,fetched_at TEXT NOT NULL
            ) STRICT;
            CREATE TABLE IF NOT EXISTS station_location_review(code TEXT PRIMARY KEY) STRICT;
            CREATE TABLE IF NOT EXISTS station_location_sync(id INTEGER PRIMARY KEY,checked TEXT NOT NULL)`);
        if (db.prepare("SELECT 1 FROM station_location_review WHERE code=?").get(code)) return null;
        update(db,trainDatabaseFile ?? (databaseFile===defaultFile ? schedules : databaseFile));
        const row=db.prepare("SELECT latitude,longitude FROM station_locations WHERE code=?").get(code);
        return row && valid(row.latitude,row.longitude) ? {...row} : null;
    } finally { db.close(); }
};
