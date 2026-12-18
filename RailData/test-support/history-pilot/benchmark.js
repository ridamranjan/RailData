"use strict";
const { DatabaseSync } = require("node:sqlite");
const { statSync } = require("node:fs");
const { randomInt } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { monitorEventLoopDelay } = require("node:perf_hooks");
const { setTimeout: sleep } = require("node:timers/promises");
const assert = require("node:assert/strict");
const { workspace, check } = require("./migration-v1");
const { decode, audit } = require("./codec");
const storage = require("./storage");
const normalize = require("../../src/common/trains/normalize");
function stats(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return Object.fromEntries(
        [50, 95, 99].map(p => ["p" + p, sorted[Math.ceil((p * values.length) / 100) - 1]]),
    );
}
function read(file, fn) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
function measure(fn) {
    const start = performance.now();
    const result = fn();
    return { ...result, ms: performance.now() - start };
}
function inventory(file) {
    return read(file, db => {
        check(db);
        const groups = audit(db);
        assert.ok(groups.every(g => !g.invalid_payload));
        return {
            rows: groups.reduce((n, g) => n + g.rows, 0),
            bytes: statSync(file).size,
            blobs: db.prepare("SELECT count(*) n FROM history WHERE typeof(payload)='blob'").get().n,
            journal: db.prepare("PRAGMA journal_mode").get().journal_mode,
        };
    });
}
async function trial(mode) {
    const work = workspace();
    try {
        work.seed();
        const before = inventory(work.consensus);
        const forward = mode === "text" ? null : measure(() => work.migrate("forward"));
        const ready = inventory(work.consensus);
        const input = read(work.information, db => {
            check(db);
            return db
                .prepare(
                    "SELECT schedule FROM provider_schedules WHERE provider='NTES' ORDER BY train_no LIMIT 105",
                )
                .all()
                .map(({ schedule }) => {
                    const raw = JSON.parse(schedule);
                    raw.trainName += " PILOT";
                    raw.reservedClasses = [...(raw.reservedClasses || []), "PILOT"];
                    return [normalize(raw), raw];
                });
        });
        assert.equal(input.length, 105);
        const metrics = { transaction: [], archive: [] };
        const save = storage(work, mode, metrics);
        const timings = [],
            lookups = [];
        const lag = monitorEventLoopDelay({ resolution: 1 });
        let busy = 0,
            locked = 0;
        const run = async f => {
            const cpu = process.cpuUsage(),
                start = performance.now();
            await f();
            const ms = performance.now() - start;
            const { user, system } = process.cpuUsage(cpu);
            return { ms, cpuPct: (user + system) / 10 / ms, peakKiB: process.resourceUsage().maxRSS };
        };
        const lookup = await run(() =>
            read(work.consensus, db => {
                const keys = db.prepare("SELECT train_no,provider FROM history ORDER BY id LIMIT 1200").all();
                const q = db.prepare(
                    "SELECT payload FROM history WHERE train_no=? AND provider=? ORDER BY id DESC LIMIT 1",
                );
                for (let i = 0; i < 1100; i++) {
                    const key = keys[(i * 719) % keys.length];
                    const start = performance.now();
                    JSON.parse(decode(q.get(key.train_no, key.provider).payload));
                    if (i >= 100) lookups.push(performance.now() - start);
                }
            }),
        );
        for (const args of input.slice(0, 5)) save("NTES", ...args);
        metrics.transaction.length = metrics.archive.length = 0;
        lag.enable();
        await sleep(10);
        const sync = await run(async () => {
            for (const args of input.slice(5)) {
                const start = performance.now();
                try {
                    save("NTES", ...args);
                } catch (error) {
                    if ((error.errcode & 255) === 5) busy++;
                    else if ((error.errcode & 255) === 6) locked++;
                    else throw error;
                    continue;
                }
                timings.push(performance.now() - start);
                await new Promise(resolve => setImmediate(resolve));
            }
        });
        await sleep(5);
        lag.disable();
        assert.equal(metrics.transaction.length, timings.length);
        const after = inventory(work.consensus);
        assert.ok(after.rows > before.rows);
        assert.equal(after.blobs, mode === "text" ? 0 : after.rows);
        const reverse = mode === "text" ? null : measure(() => work.migrate("reverse"));
        const restored = inventory(work.consensus);
        assert.equal(restored.rows, after.rows);
        assert.equal(restored.blobs, 0);
        assert.equal(before.journal, restored.journal);
        read(work.information, check);
        return {
            node: process.version,
            mode,
            before,
            forward,
            ready,
            after,
            reverse,
            restored,
            lookup: { ...lookup, ...stats(lookups) },
            sync: {
                ...sync,
                ...stats(timings),
                savesPerSec: (timings.length * 1000) / sync.ms,
                busy,
                locked,
            },
            archive: { n: metrics.archive.length, ...stats(metrics.archive) },
            transaction: stats(metrics.transaction),
            delayMs: Object.fromEntries([50, 95, 99].map(p => ["p" + p, lag.percentile(p) / 1e6])),
            peakKiB: process.resourceUsage().maxRSS,
        };
    } finally {
        work.close();
    }
}
if (process.argv.length === 2) {
    const modes = ["text", "frame", "prepare"];
    for (let i = 2; i > 0; i--) {
        const j = randomInt(i + 1);
        [modes[i], modes[j]] = [modes[j], modes[i]];
    }
    for (let round = 1; round <= 3; round++) {
        for (const mode of modes) {
            const output = execFileSync(process.execPath, [__filename, mode], { encoding: "utf8" });
            console.log(JSON.stringify({ round, ...JSON.parse(output) }));
        }
        modes.push(modes.shift());
    }
} else if (["text", "frame", "prepare"].includes(process.argv[2])) {
    trial(process.argv[2]).then(result => console.log(JSON.stringify(result)));
} else throw new Error("Invalid mode");
