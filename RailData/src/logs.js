"use strict";
const { DatabaseSync } = require("node:sqlite");
const { join, dirname } = require("node:path");
const { mkdirSync } = require("node:fs");

module.exports = function createLogs(file = join(__dirname,"../database/requests.sqlite")) {
    let db;
    function open() {
        if (db) return db;
        if (file !== ":memory:") mkdirSync(dirname(file), {recursive:true});
        db = new DatabaseSync(file);
        db.exec(`CREATE TABLE IF NOT EXISTS requests (
            time INTEGER, path TEXT, status INTEGER, duration REAL, providers TEXT
        ); CREATE INDEX IF NOT EXISTS by_time ON requests(time)`);
        if (!db.prepare("PRAGMA table_info(requests)").all().some(column => column.name === "providers")) {
            db.exec("ALTER TABLE requests ADD COLUMN providers TEXT");
        }
        if (!db.prepare("PRAGMA table_info(requests)").all().some(column => column.name === "usage_units")) {
            db.exec("ALTER TABLE requests ADD COLUMN usage_units INTEGER");
        }
        return db;
    }
    const cutoff = () => Date.now() - 14 * 86400000;
    return {
        record(path,status,duration,providers = [], usage = null) {
            try {
                open().prepare("DELETE FROM requests WHERE time < ?").run(cutoff());
                db.prepare("INSERT INTO requests(time,path,status,duration,providers,usage_units) VALUES(?,?,?,?,?,?)")
                    .run(Date.now(),path,status,duration,providers.length ? JSON.stringify(providers) : null,usage);
            } catch {
                console.warn("Could not save the request log.");
            }
        },
        read: () => open().prepare("SELECT * FROM requests WHERE time >= ? ORDER BY time DESC, rowid DESC")
            .all(cutoff()).map(({providers,usage_units,...row}) => {
                row.path = row.path.replace("/request/Fallback/", "/request/Seqential/");
                if (providers) row.providers = JSON.parse(providers);
                // Name searches bill successful batches independently of provider attempts.
                row.requestCount = usage_units ?? (row.providers?.length || 1);
                return row;
            }),
        close: () => db?.close()
    };
};
