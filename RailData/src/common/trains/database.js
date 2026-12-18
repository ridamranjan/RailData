"use strict";

const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");
const { mkdirSync, statSync } = require("node:fs");
const consensus = require("./consensus");
const combine = require("./combine");
const { parseStoredSchedule } = require("./normalize");
const providerOrder = ["IndianRailways", "NTES", "RailYatri", "ConfirmTKT", "eRail"];

const defaultFile = path.resolve(__dirname, "../../../database/train-information.sqlite");
const maxAgeMs = 24 * 60 * 60 * 1000;
const directory = require("./directory");

// Existing databases already record UTC fetch times. Reads never extend the lifetime.
function freshPayload(row, trainNumber, now) {
    if (!row) return null;
    const fetched = Date.parse(row.fetched_at);
    if (!Number.isFinite(fetched) || fetched > now || now - fetched >= maxAgeMs ||
        new Date(fetched).toISOString() !== row.fetched_at) return null;
    let payload;
    try { payload = JSON.parse(row.payload); } catch { return null; }
    const data = payload?.data;
    if (payload?.success !== true || data?.trainInfo?.train_no !== trainNumber ||
        (data.trainInfo.classes != null && !Array.isArray(data.trainInfo.classes)) ||
        !Array.isArray(data.route) || !data.route.length ||
        !data.route.every(stop => typeof stop?.stnCode === "string" && stop.stnCode)) return null;
    return payload;
}

function open(file = defaultFile) {
    mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    try {
        db.exec(`
            PRAGMA busy_timeout = 3000;
            CREATE TABLE IF NOT EXISTS train_information (
                provider TEXT NOT NULL,
                train_no TEXT NOT NULL,
                fetched_at TEXT NOT NULL,
                payload TEXT NOT NULL CHECK(json_valid(payload)),
                PRIMARY KEY (provider, train_no)
            ) STRICT;
            CREATE INDEX IF NOT EXISTS by_train ON train_information(train_no);
            CREATE INDEX IF NOT EXISTS by_schedule_fetch ON train_information(fetched_at);
            CREATE TABLE IF NOT EXISTS train_comparisons (
                train_no TEXT PRIMARY KEY,
                metadata TEXT NOT NULL CHECK(json_valid(metadata))
            ) STRICT;
            CREATE TABLE IF NOT EXISTS provider_schedules (
                provider TEXT NOT NULL, train_no TEXT NOT NULL, fetched_at TEXT NOT NULL,
                schedule TEXT NOT NULL CHECK(json_valid(schedule)),
                PRIMARY KEY (provider, train_no)
            ) STRICT;
        `);
        directory.initialize(db);
        return db;
    } catch (error) {
        db.close();
        throw error;
    }
}

function rowsFor(db, trainNumber) {
    // Avoid copying expired JSON across the SQLite boundary. freshPayload still validates
    // the canonical UTC timestamp, current age and response identity after the read.
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
    const rows = db.prepare(`SELECT provider, fetched_at, payload FROM train_information
        WHERE train_no = ? AND fetched_at > ?`).all(trainNumber, cutoff);
    const now = Date.now();
    return providerOrder.flatMap(provider => {
        const row = rows.find(item => item.provider === provider);
        const payload = freshPayload(row, trainNumber, now);
        return payload ? [{ provider, fetchedAt: row.fetched_at, data: payload.data }] : [];
    });
}

function saveComparison(db, trainNumber) {
    const rows = rowsFor(db, trainNumber);
    if (!rows.length) return;
    // Provider payloads are already stored in train_information.
    const { records, ...metadata } = combine(rows, true).comparison;
    db.prepare("INSERT OR REPLACE INTO train_comparisons VALUES (?, ?)")
        .run(trainNumber, JSON.stringify(metadata));
}

function backfill(file) {
    const db = open(file);
    try {
        db.exec("BEGIN IMMEDIATE");
        const missing = db.prepare(`SELECT train_no FROM train_information
            EXCEPT SELECT train_no FROM train_comparisons`).all();
        for (const row of missing) saveComparison(db, row.train_no);
        db.exec("COMMIT");
    } finally {
        db.close();
    }
}

function save(provider, result, file, schedule) {
    const db = open(file);
    try {
        const number = result.data.trainInfo.train_no;
        if (schedule) consensus.attach(db,file,true);
        const now = new Date().toISOString();
        db.exec("BEGIN IMMEDIATE");
        db.prepare(`INSERT INTO train_information (provider, train_no, fetched_at, payload)
            VALUES (?, ?, ?, ?) ON CONFLICT(provider, train_no) DO UPDATE SET
            fetched_at = excluded.fetched_at, payload = excluded.payload`)
            .run(provider, number, now, JSON.stringify(result));
        directory.save(db, provider, number, result.data.trainInfo.train_name, now, result.data.trainInfo);
        if (schedule) {
            const previous=db.prepare("SELECT schedule AS payload,fetched_at FROM provider_schedules WHERE provider=? AND train_no=?").get(provider,number);
            const payload=JSON.stringify(schedule);
            consensus.archive(db,number,provider,previous,payload);
            db.prepare("INSERT OR REPLACE INTO provider_schedules VALUES (?, ?, ?, ?)")
                .run(provider, number, now, payload);
            consensus.update(db,number);
        }
        saveComparison(db, number);
        db.exec("COMMIT");
    } finally {
        db.close();
    }
}

function read(provider, trainNumber, file = defaultFile) {
    if (!statSync(file, { throwIfNoEntry: false })) return null;
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        db.exec("PRAGMA busy_timeout = 3000");
        const row = db.prepare(`SELECT fetched_at, payload FROM train_information
            WHERE provider = ? AND train_no = ?`).get(provider, trainNumber);
        const response = freshPayload(row, trainNumber, Date.now());
        return response ? { fetchedAt: row.fetched_at, response } : null;
    } finally {
        db.close();
    }
}

// Read all providers in one SQLite snapshot, without creating a database on a miss.
function readAll(trainNumber, file = defaultFile) {
    if (!statSync(file, { throwIfNoEntry: false })) return [];
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        db.exec("PRAGMA busy_timeout = 3000");
        return rowsFor(db, trainNumber);
    } finally {
        db.close();
    }
}

function importDirectory(entries, file) {
    const db = open(file);
    try {
        return directory.importList(db, entries);
    } finally { db.close(); }
}

function searchDirectory(params, file) {
    const db = open(file);
    try {
        return directory.search(db, params, providerOrder);
    } finally { db.close(); }
}

function directoryRows(query, file, count, byNumber=false, types) {
    const db = open(file);
    try {
        const indexed=consensus.attach(db,file);
        // A category must match the type shown in the default result.
        const categorySource=indexed ? `SELECT d.train_no,coalesce(s.train_type,d.train_type) train_type,
            d.schedule_fetched_at,d.provider FROM train_directory d
            LEFT JOIN consensus.schedules s ON s.train_no=d.train_no` : "SELECT * FROM train_directory";
        const rows = types ? db.prepare(`WITH ranked AS (
            SELECT train_no, train_type, row_number() OVER (
                PARTITION BY train_no ORDER BY schedule_fetched_at DESC, provider
            ) AS position FROM (${categorySource}) WHERE train_type IS NOT NULL
        ), matches AS (
            SELECT train_no FROM ranked WHERE position=1
            AND replace(replace(upper(trim(train_type)), '_', ' '), '-', ' ') IN (${types.map(()=>"?").join(",")})
            ORDER BY train_no LIMIT ?
        )
        SELECT d.* FROM matches m JOIN train_directory d ON d.train_no=m.train_no
        ORDER BY d.train_no,d.provider`).all(...types,count) : byNumber
            ? db.prepare("SELECT * FROM train_directory WHERE train_no=?").all(query)
            : db.prepare(`WITH matches AS (
                SELECT DISTINCT train_no FROM train_directory
                WHERE instr(train_name, ?) > 0 ORDER BY train_no LIMIT ?
            )
            SELECT d.* FROM matches m JOIN train_directory d ON d.train_no=m.train_no
            ORDER BY d.train_no`).all(query,count);
        const matches = new Map();
        for (const row of rows) {
            if (!matches.has(row.train_no)) matches.set(row.train_no,{
                trainNo:row.train_no,aliases:new Map(),schedules:new Map()
            });
            const match = matches.get(row.train_no);
            if (types || byNumber || row.train_name.includes(query)) match.aliases.set(row.provider,row.train_name);
            if (row.schedule_fetched_at) match.schedules.set(row.provider,row);
        }
        if (indexed && matches.size) {
            const columns = "running_days,train_type,source_departure,travel_minutes,fetched_at AS schedule_fetched_at";
            if (matches.size === 1) {
                const [match] = matches.values();
                match.consensus = db.prepare(`SELECT ${columns} FROM consensus.schedules WHERE train_no=?`).get(match.trainNo);
            } else {
                const summaries = db.prepare(`SELECT train_no, ${columns} FROM consensus.schedules
                    WHERE train_no IN (SELECT value FROM json_each(?))`);
                for (const { train_no, ...summary } of summaries.iterate(JSON.stringify([...matches.keys()]))) {
                    matches.get(train_no).consensus = summary;
                }
            }
        }
        return [...matches.values()];
    } finally { db.close(); }
}

// The route index survives the live response TTL. A summary alone cannot serve a journey.
function syncCandidates(file) {
    const db=open(file);
    try {
        const missing=new Set(db.prepare("SELECT DISTINCT train_no FROM train_directory ORDER BY train_no")
            .all().map(row=>row.train_no));
        // Any valid route covers the number. Sorting the full JSON documents cannot change membership.
        const schedules=db.prepare("SELECT train_no,schedule FROM provider_schedules");
        for (const {train_no,schedule} of schedules.iterate()) {
            if (!missing.size) break;
            if (!missing.has(train_no)) continue;
            if (parseStoredSchedule(schedule, train_no)) missing.delete(train_no);
        }
        return [...missing];
    } finally { db.close(); }
}

function autocomplete(query, count, file) {
    const db = open(file);
    try {
        // Increment the final digit to bound the prefix, including prefixes ending in 9.
        const numeric = /^\d+$/.test(query);
        const bindings = { $q: query, $count: count };
        if (numeric) bindings.$end = query.slice(0, -1) + String.fromCharCode(query.charCodeAt(query.length - 1) + 1);
        const filter = numeric
            ? "train_no >= $q AND train_no < $end"
            : "instr(train_name, $q) > 0";
        // SQLite takes train_name from the row supplying the sole MIN aggregate.
        // Prefixing the name with one digit breaks priority ties alphabetically.
        return db.prepare(`WITH ranked AS (
            SELECT train_no, train_name, MIN(CASE
                WHEN train_no = $q OR train_name = $q THEN '0'
                WHEN instr(train_no,$q) = 1 OR instr(train_name,$q) = 1 THEN '1'
                WHEN instr(train_name,' ' || $q) > 0 THEN '2'
                ELSE '3' END || train_name) AS best
            FROM train_directory WHERE ${filter}
            GROUP BY train_no
        )
        SELECT train_no AS trainNo, train_name AS trainName FROM ranked
        ORDER BY substr(best, 1, 1), train_no LIMIT $count`)
            .all(bindings);
    } finally { db.close(); }
}

module.exports = { autocomplete, save, read, readAll, backfill, importDirectory, searchDirectory, directoryRows, syncCandidates };
