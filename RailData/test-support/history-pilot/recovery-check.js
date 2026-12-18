"use strict";
// Focused controls run after the main trials. No provider access or volume-filling writes.
const fs = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { Worker, workerData, isMainThread, parentPort } = require("node:worker_threads");
const { once } = require("node:events");
const assert = require("node:assert/strict");
const { getHeapStatistics } = require("node:v8");
const { workspace, check } = require("./migration-v1");
const { records, audit } = require("./codec");
const storage = require("./storage");
const normalize = require("../../src/common/trains/normalize");
const request = require("../../src/api/v1/train-information/request");
const { stats } = require("./summarize");

function hold() {
    const { file, writer } = workerData;
    const db = new DatabaseSync(file, { readOnly: !writer });
    db.exec(writer ? "BEGIN IMMEDIATE" : "BEGIN");
    if (!writer) db.prepare("SELECT id FROM history LIMIT 1").get();
    const start = performance.now();
    parentPort.postMessage("held");
    setTimeout(() => {
        db.exec("ROLLBACK");
        parentPort.postMessage(performance.now() - start);
        db.close();
    }, 100);
}
function read(file, fn) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
function history(file, limit = Infinity) {
    return read(file, db => {
        check(db);
        const hash = createHash("sha256");
        let count = 0;
        for (const record of records(db)) {
            if (count === limit) break;
            hash.update(JSON.stringify({ ...record, id: String(record.id) }) + "\n");
            count++;
        }
        assert.ok(audit(db).every(g => !g.invalid_payload));
        return {
            count,
            digest: hash.digest("hex"),
            journal: db.prepare("PRAGMA journal_mode").get().journal_mode,
        };
    });
}
function parity(work, fixtures) {
    const options = { databaseFile: work.information };
    const h = createHash("sha256");
    for (const [, raw] of fixtures) {
        for (const provider of ["NTES", "Consensus"]) {
            h.update(JSON.stringify(request.readStored(raw.trainNumber, { ...options, provider })));
        }
        h.update(JSON.stringify(request.readComparison(raw.trainNumber, options)));
    }
    return h.digest("hex");
}
function plans(work) {
    return read(work.information, db => {
        check(db);
        const q = db.prepare(
            "SELECT schedule FROM provider_schedules WHERE provider='NTES' ORDER BY length(schedule) LIMIT 20 OFFSET ?",
        );
        return [0, 4100].flatMap(offset =>
            q.all(offset).map(r => {
                const raw = JSON.parse(r.schedule);
                raw.trainName += " TEST";
                raw.reservedClasses = [...(raw.reservedClasses || []), "TEST"];
                return [normalize(raw), raw];
            }),
        );
    });
}
async function verify(work, mode, before) {
    const fixtures = plans(work);
    const metrics = { transaction: [], archive: [] };
    const save = storage(work, mode, metrics);
    const allocated = [];
    for (const fixture of fixtures) {
        const start = getHeapStatistics().total_allocated_bytes;
        save("NTES", ...fixture);
        if (start !== undefined) allocated.push(getHeapStatistics().total_allocated_bytes - start);
    }
    const locks = [];
    for (const writer of [true, false]) {
        const worker = new Worker(__filename, {
            workerData: { file: writer ? work.information : work.consensus, writer },
        });
        await once(worker, "message");
        const done = once(worker, "message");
        const m = (metrics.current = { encode: 0, merged: 0, provider: 0 });
        const start = performance.now();
        save("NTES", ...fixtures[0]);
        const total = performance.now() - start;
        const [held] = await done;
        locks.push({ block: writer ? "writer" : "reader", held, begin: m.begin, commit: m.commit, total });
    }
    const beforeReverse = history(work.consensus);
    assert.deepEqual(history(work.consensus, before.count), before);
    const api = parity(work, fixtures);
    const reversed = mode === "text" ? null : work.migrate("reverse");
    assert.deepEqual(history(work.consensus), beforeReverse);
    assert.equal(api, parity(work, fixtures));
    read(work.information, check);
    return {
        mode,
        locks,
        allocatedBytes: allocated.length ? stats(allocated) : null,
        records: beforeReverse.count,
        reversed,
        apiComparisons: fixtures.length * 3,
    };
}
async function main() {
    const master = workspace();
    try {
        master.seed();
        const before = history(master.consensus);
        const forward = master.migrate("forward");
        assert.deepEqual(history(master.consensus), before);
        const modes = [];
        for (const mode of ["text", "frame", "prepare"]) {
            const copy = workspace();
            try {
                fs.copyFileSync(master.information, copy.information);
                fs.copyFileSync(
                    mode === "text" ? join(master.dir, "forward.original") : master.consensus,
                    copy.consensus,
                );
                modes.push(await verify(copy, mode, before));
            } finally {
                copy.close();
            }
        }
        console.log(JSON.stringify({ node: process.version, forward, modes }, null, 2));
    } finally {
        master.close();
    }
}
if (isMainThread) main();
else hold();
