"use strict";

// Offline inventory. Emit counts only, never payloads, cache keys or request paths.
const { DatabaseSync } = require("node:sqlite");
const { readdirSync } = require("node:fs");
const { join } = require("node:path");
const folder = join(__dirname, "../database");
const quote = name => '"' + name.replaceAll('"', '""') + '"';

function replay(db, merged) {
    const view = require("./common/normalized-view");
    const directory = require("./common/stations/database").stationReader();
    const totals = new Map();
    try {
        const sql = merged
            ? "SELECT 'Consensus' AS provider,payload FROM schedules"
            : "SELECT provider,payload FROM train_information";
        for (const { provider, payload } of db.prepare(sql).iterate()) {
            if (!totals.has(provider))
                totals.set(provider, { schedules: 0, directory: 0, missing: 0, malformed: 0 });
            const counts = totals.get(provider);
            let data;
            try {
                data = JSON.parse(payload)?.data;
            } catch (error) {
                if (!(error instanceof SyntaxError)) throw error;
            }
            if (!data?.trainInfo || !Array.isArray(data.route) || data.route.some(stop => !stop?.stnCode)) {
                counts.malformed++;
                continue;
            }
            // Reuse one directory snapshot. The separate train summary is irrelevant to stop coverage.
            const result = view("train-information", data, { directory, databaseFile: ":memory:" });
            counts.schedules++;
            for (const stop of result.data.route) {
                const source = result.stations[stop.stationCode]?.coordinateSource;
                if (!source) counts.missing++;
                if (source === "directory") counts.directory++;
            }
        }
        for (const [provider, counts] of totals) console.log("replay", provider, JSON.stringify(counts));
    } finally {
        directory.close();
    }
}

const files = readdirSync(folder, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(db|sqlite)$/i.test(entry.name))
    .map(entry => entry.name);
const inventory = { databases: files.length, tables: 0, indexes: 0, views: 0, triggers: 0, bytes: 0 };
for (const file of files) {
    const db = new DatabaseSync(join(folder, file), { readOnly: true });
    try {
        db.exec("BEGIN");
        const bytes =
            db.prepare("PRAGMA page_count").get().page_count * db.prepare("PRAGMA page_size").get().page_size;
        inventory.bytes += bytes;
        const tables = db
            .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'")
            .all();
        inventory.tables += tables.length;
        const counts = db
            .prepare(
                "SELECT count(*) FILTER (WHERE type='view') AS views, count(*) FILTER (WHERE type='trigger') AS triggers FROM sqlite_schema",
            )
            .get();
        inventory.views += counts.views;
        inventory.triggers += counts.triggers;
        const check = db.prepare("PRAGMA quick_check").get().quick_check;
        console.log(file, check === "ok" ? "ok" : "failed", bytes, "bytes");
        if (check !== "ok") process.exitCode = 1;
        for (const { name } of tables) {
            const table = quote(name);
            inventory.indexes += db.prepare("PRAGMA index_list(" + table + ")").all().length;
            const fields = db
                .prepare("PRAGMA table_info(" + table + ")")
                .all()
                .map(row => row.name);
            if (file === "train-consensus.sqlite" && name === "history") {
                const { audit } = require("../test-support/history-pilot/codec");
                for (const row of audit(db)) console.log(name, JSON.stringify(row));
                continue;
            }
            const group = fields.includes("provider")
                ? "provider"
                : fields.includes("source") && name === "station_sync"
                  ? "source"
                  : null;
            const json = fields.filter(field => ["payload", "data", "schedule", "metadata"].includes(field));
            const columns = [
                group,
                "count(*) AS rows",
                ...json.map(
                    field => "count(*) FILTER (WHERE NOT json_valid(" + field + ")) AS invalid_" + field,
                ),
            ].filter(Boolean);
            const sql =
                "SELECT " + columns.join(",") + " FROM " + table + (group ? " GROUP BY " + group : "");
            for (const row of db.prepare(sql).all()) console.log(name, JSON.stringify(row));
        }
        if (file === "train-information.sqlite" || file === "train-consensus.sqlite") {
            const merged = file === "train-consensus.sqlite";
            const sql = `SELECT ${merged ? "'Consensus'" : "provider"} AS source, count(*) AS stops,
                sum(json_extract(value,'$.coordinates.latitude') IS NULL OR
                    json_extract(value,'$.coordinates.longitude') IS NULL) AS missingPair,
                sum(json_extract(value,'$.platform') IS NULL) AS missingPlatform
                FROM ${merged ? "schedules" : "train_information"},
                json_each(CASE WHEN json_valid(payload) THEN payload END,'$.data.route') GROUP BY source`;
            for (const row of db.prepare(sql).all()) console.log("route", JSON.stringify(row));
            if (process.argv.includes("--replay")) replay(db, merged);
        }
    } finally {
        db.close();
    }
}
console.log("inventory", JSON.stringify(inventory));
