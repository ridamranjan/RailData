"use strict";

const { DatabaseSync } = require("node:sqlite");
const { mkdirSync } = require("node:fs");
const path = require("node:path");

const defaultFile = path.resolve(__dirname, "../../../../database/station-timetable.sqlite");
const lifetime = 24 * 60 * 60 * 1000;

function access(file = defaultFile, operation) {
    const owned = typeof file === "string";
    if (owned) mkdirSync(path.dirname(file), { recursive: true });
    const db = owned ? new DatabaseSync(file) : file;
    try {
        db.exec(`PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS station_timetable (
                provider TEXT NOT NULL, station TEXT NOT NULL, journey_date TEXT NOT NULL,
                fetched_at INTEGER NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY (provider, station, journey_date)
            ); CREATE INDEX IF NOT EXISTS timetable_expiry ON station_timetable(fetched_at)`);
        return operation(db);
    } finally {
        if (owned) db.close();
    }
}

exports.read = (file, key) => access(file, db => {
    const now = Date.now();
    const row = db.prepare(`SELECT payload FROM station_timetable
        WHERE provider=? AND station=? AND journey_date=? AND fetched_at>? AND fetched_at<=?`)
        .get(...key, now - lifetime, now);
    if (!row) return null;
    let result;
    try { result = JSON.parse(row.payload); }
    catch { return null; }
    const data = result?.data;
    return result?.success === true && data?.station === key[1] && Array.isArray(data.trains)
        && data.totalTrains === data.trains.length && data.trains.every(train => train?.trainNo)
        ? result : null;
});

exports.write = (file, key, result) => access(file, db => {
    const now = Date.now();
    db.prepare(`INSERT INTO station_timetable (provider,station,journey_date,fetched_at,payload)
        VALUES (?,?,?,?,?) ON CONFLICT(provider,station,journey_date)
        DO UPDATE SET fetched_at=excluded.fetched_at, payload=excluded.payload`)
        .run(...key, now, JSON.stringify(result));
    db.prepare("DELETE FROM station_timetable WHERE fetched_at <= ?").run(now - lifetime);
});
