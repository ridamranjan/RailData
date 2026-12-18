"use strict";
// Run the actual storage module in a private CommonJS scope. Only this instance
// receives the instrumented SQLite constructor. No changes to require.cache.
const { compileFunction } = require("node:vm");
const { createRequire } = require("node:module");
const { readFileSync } = require("node:fs");
const { dirname } = require("node:path");
const sqlite = require("node:sqlite");
const { isPrivate } = require("./migration-v1");
const { encode } = require("./codec");

function storage(work, mode, metrics = { archive: [], transaction: [] }, afterBegin) {
    if (!isPrivate(work)) throw new Error("Pilot requires scratch pair");
    if (!["text", "frame", "prepare"].includes(mode)) throw new Error("Unknown pilot mode");
    let pending;
    function compress(text) {
        const start = performance.now();
        const result = encode(text);
        if (metrics.current) metrics.current.encode += performance.now() - start;
        return result;
    }
    class PilotDB extends sqlite.DatabaseSync {
        constructor(file) {
            if (!isPrivate(work) || file !== work.information) throw new Error("Pilot requires scratch pair");
            super(file);
        }
        exec(sql) {
            if (sql === "BEGIN IMMEDIATE" && mode === "prepare") {
                const old = this.prepare(
                    "SELECT schedule,fetched_at FROM provider_schedules WHERE train_no=? AND provider=?",
                ).get(pending.number, pending.provider);
                if (old && old.schedule !== pending.current)
                    pending.previous = { ...old, frame: compress(old.schedule) };
            }
            const started = performance.now();
            super.exec(sql);
            if (metrics.current && sql === "BEGIN IMMEDIATE")
                metrics.current.begin = performance.now() - started;
            if (metrics.current && sql === "COMMIT") metrics.current.commit = performance.now() - started;
            if (sql === "BEGIN IMMEDIATE") {
                this.start = performance.now();
                afterBegin?.(this);
            }
            if (sql === "COMMIT" && this.start !== undefined)
                metrics.transaction.push(performance.now() - this.start);
        }
        prepare(sql) {
            const statement = super.prepare(sql);
            if (!sql.startsWith("INSERT INTO consensus.history(")) return statement;
            return {
                run: (number, provider, fetched, replaced, text) => {
                    const start = performance.now();
                    if (metrics.current) metrics.current[provider === "Consensus" ? "merged" : "provider"]++;
                    const old = pending.previous;
                    // The real archive path obtained these values again under BEGIN IMMEDIATE.
                    const reuse =
                        old &&
                        pending.number === number &&
                        pending.provider === provider &&
                        old.fetched_at === fetched &&
                        old.schedule === text;
                    const value = mode === "text" ? text : reuse ? old.frame : compress(text);
                    const result = statement.run(number, provider, fetched, replaced, value);
                    metrics.archive.push(performance.now() - start);
                    return result;
                },
            };
        }
    }
    const file = require.resolve("../../src/common/trains/database");
    const load = createRequire(file);
    const local = { exports: {} };
    compileFunction(readFileSync(file, "utf8"), ["require", "module", "__dirname"], { filename: file })(
        name => (name === "node:sqlite" ? { DatabaseSync: PilotDB } : load(name)),
        local,
        dirname(file),
    );
    return (provider, result, schedule) => {
        pending = {
            number: result.data.trainInfo.train_no,
            provider,
            current: mode === "prepare" ? JSON.stringify(schedule) : null,
        };
        try {
            local.exports.save(provider, result, work.information, schedule);
        } finally {
            pending = null;
        }
    };
}
module.exports = storage;
