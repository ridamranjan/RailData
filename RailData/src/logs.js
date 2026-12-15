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
            time INTEGER, path TEXT, status INTEGER, duration REAL
        ); CREATE INDEX IF NOT EXISTS by_time ON requests(time)`);
        return db;
    }
    const cutoff = () => Date.now() - 14 * 86400000;
    return {
        record(path,status,duration) {
            try {
                open().prepare("DELETE FROM requests WHERE time < ?").run(cutoff());
                db.prepare("INSERT INTO requests VALUES(?,?,?,?)").run(Date.now(),path,status,duration);
            } catch {
                console.warn("Could not save the request log.");
            }
        },
        read: () => open().prepare("SELECT * FROM requests WHERE time >= ? ORDER BY time DESC, rowid DESC").all(cutoff()),
        close: () => db?.close()
    };
};
