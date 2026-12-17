"use strict";

const { ApiError } = require("../error");

const upsert = `INSERT INTO train_directory(provider,train_no,train_name,updated_at)
    VALUES (?,?,?,?) ON CONFLICT(provider,train_no) DO UPDATE SET
    train_name=excluded.train_name, updated_at=excluded.updated_at
    WHERE excluded.updated_at >= train_directory.updated_at`;

const normalize = text => text.trim().replace(/\s+/g," ").toUpperCase();
const validNumber = number => /^\d{5}$/.test(number) && number !== "00000";

function save(db, provider, number, name, time, info) {
    if (!validNumber(number) || typeof name !== "string" || !name.trim()) return;
    db.prepare(upsert).run(provider, number, normalize(name), time);
    if (!info) return;
    const duration=info.travel_time?.match(/^(\d+):([0-5]\d)(?: hrs)?$/);
    const minutes=duration ? Number(duration[1])*60+Number(duration[2]) : null;
    db.prepare(`UPDATE train_directory SET
        running_days=coalesce(?,running_days), train_type=coalesce(?,train_type),
        source_departure=coalesce(?,source_departure), travel_minutes=coalesce(?,travel_minutes),
        schedule_fetched_at=? WHERE provider=? AND train_no=?
        AND (schedule_fetched_at IS NULL OR schedule_fetched_at<=?)`)
        .run(/^[01]{7}$/.test(info.running_days)?info.running_days:null,info.type||null,
            info.from_time||null,minutes,time,provider,number,time);
}

function initialize(db) {
    if (db.prepare("SELECT 1 FROM pragma_table_info('train_directory') WHERE name='schedule_fetched_at'").get()) return;
    db.exec("BEGIN IMMEDIATE");
    try {
        db.exec(`CREATE TABLE IF NOT EXISTS train_directory (
            provider TEXT NOT NULL, train_no TEXT NOT NULL, train_name TEXT NOT NULL,
            updated_at TEXT NOT NULL, PRIMARY KEY (provider,train_no)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS directory_number ON train_directory(train_no);
        CREATE INDEX IF NOT EXISTS directory_name ON train_directory(train_name,train_no);`);
        const columns=new Set(db.prepare("PRAGMA table_info(train_directory)").all().map(c=>c.name));
        for (const column of ["running_days","train_type","source_departure","travel_minutes","schedule_fetched_at"]) {
            if (!columns.has(column)) db.exec("ALTER TABLE train_directory ADD COLUMN "+column+
                (column==="travel_minutes"?" INTEGER":" TEXT"));
        }
        // Train identities remain useful after the associated timetable expires.
        for (const row of db.prepare("SELECT provider,train_no,payload,fetched_at FROM train_information").iterate()) {
            const info = JSON.parse(row.payload)?.data?.trainInfo;
            const time = Date.parse(row.fetched_at);
            if (info?.train_no === row.train_no && time <= Date.now()) {
                save(db,row.provider,row.train_no,info.train_name,new Date(time).toISOString(),info);
            }
        }
        db.exec("COMMIT");
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}

function importList(db, entries) {
    if (!Array.isArray(entries) || !entries.length) throw new ApiError("SERVICE_UNAVAILABLE");
    const records = new Map();
    for (const item of entries) {
        const match = typeof item === "string" && item.match(/^(\d{5})\s+-\s+(.+)$/);
        if (!match || !validNumber(match[1]) || !match[2].trim()) throw new ApiError("SERVICE_UNAVAILABLE");
        records.set(match[1],normalize(match[2]));
    }
    const now = new Date().toISOString();
    const insert = db.prepare(upsert);
    db.exec("BEGIN IMMEDIATE");
    try {
        for (const [number,name] of records) insert.run("IndianRailways",number,name,now);
        db.exec("COMMIT");
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
    return records.size;
}

function search(db, params, providers) {
    const byNumber = params.has("number");
    if (byNumber === params.has("name")) throw new ApiError("BAD_REQUEST");
    const query = normalize(params.get(byNumber ? "number" : "name"));
    if (!query || query.length > 160) throw new ApiError("BAD_REQUEST");
    if (byNumber && !validNumber(query)) throw new ApiError("INVALID_TRAIN_NUMBER");
    const provider = providers.find(p=>p.toLowerCase() === params.get("provider")?.toLowerCase());
    if (params.has("provider") && !provider) throw new ApiError("BAD_REQUEST");
    const field = byNumber ? "train_no" : "train_name";
    const rows = db.prepare(`SELECT provider,train_no,train_name FROM train_directory
        WHERE ${field} = ? AND (? IS NULL OR provider = ?) ORDER BY train_no`).all(query,provider ?? null,provider ?? null);
    // A provider alias can match the name, but each distinct number appears only once.
    const matches = new Map();
    for (const row of rows) {
        const prior = matches.get(row.train_no);
        if (!prior || providers.indexOf(row.provider) < providers.indexOf(prior.provider)) matches.set(row.train_no,row);
    }
    const trains = Array.from(matches.values(),row=>({trainNo:row.train_no,trainName:row.train_name}));
    return {success:true,data:{query,count:trains.length,trains}};
}

module.exports = {initialize,save,importList,search};
