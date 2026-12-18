"use strict";
const fs = require("node:fs");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { PerformanceObserver, monitorEventLoopDelay } = require("node:perf_hooks");
const { Worker, isMainThread, workerData, parentPort } = require("node:worker_threads");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { randomInt } = require("node:crypto");
const { gzipSync } = require("node:zlib");
const { tmpdir } = require("node:os");
const assert = require("node:assert/strict");
const { workspace, check } = require("./migration-v1");
const { decode, audit } = require("./codec");
const storage = require("./storage");
const normalize = require("../../src/common/trains/normalize");
const now = () => performance.now();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function use(file, fn) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
function reader() {
    const { information, consensus, signal, keys } = workerData;
    const request = require("../../src/api/v1/train-information/request");
    const db = new DatabaseSync(consensus, { readOnly: true });
    db.exec("PRAGMA busy_timeout=3000");
    const lookup = db.prepare("SELECT payload FROM history WHERE id=?");
    const ids = db.prepare("SELECT id FROM history ORDER BY id LIMIT 1000").all();
    let i = 0,
        busy = 0;
    const readings = [];
    parentPort.postMessage("ready");
    while (!signal[0]) {
        const start = now();
        try {
            const number = keys[(i * 43) % keys.length];
            const result = request.readStored(number, { provider: "Consensus", databaseFile: information });
            assert.equal(result.data.trainInfo.train_no, number);
            const end = now();
            const row = lookup.get(ids[(i * 719) % ids.length].id);
            const decodedAt = now();
            const text = decode(row.payload);
            const done = now();
            JSON.parse(text);
            readings.push([Date.now(), end - start, decodedAt - end, done - decodedAt]);
            i++;
        } catch (error) {
            if ([5, 6].includes(error.errcode & 255)) busy++;
            else throw error;
        }
        Atomics.wait(signal, 0, 0, 12);
    }
    db.close();
    parentPort.postMessage({ readings, busy });
}
function memory() {
    const { rss, heapUsed, heapTotal, external, arrayBuffers } = process.memoryUsage();
    return { rss, heapUsed, heapTotal, external, arrayBuffers };
}
async function trial(dir, mode, n) {
    const work = workspace();
    try {
        fs.copyFileSync(join(dir, "train-information.sqlite"), work.information);
        fs.copyFileSync(
            join(dir, mode === "text" ? "forward.original" : "train-consensus.sqlite"),
            work.consensus,
        );
        const fixtures = use(work.information, db => {
            const q = db.prepare(
                "SELECT schedule FROM provider_schedules WHERE provider='NTES' ORDER BY length(schedule) LIMIT 60 OFFSET ?",
            );
            return [0, 4100].flatMap(offset =>
                q.all(offset).map(r => {
                    const raw = JSON.parse(r.schedule);
                    const changed = {
                        ...raw,
                        trainName: raw.trainName + " PILOT",
                        reservedClasses: [...(raw.reservedClasses || []), "PILOT"],
                    };
                    return [raw, changed].map(s => [normalize(s), s]);
                }),
            );
        });
        assert.equal(fixtures.length, 120);
        const keys = fixtures.map(x => x[0][1].trainNumber);
        const signal = new Int32Array(new SharedArrayBuffer(4));
        const worker = new Worker(__filename, {
            workerData: { information: work.information, consensus: work.consensus, keys, signal },
        });
        await once(worker, "message");
        const completed = once(worker, "message");
        const metrics = { archive: [], transaction: [] };
        const save = storage(work, mode, metrics);
        const gc = [];
        const observer = new PerformanceObserver(list => {
            for (const e of list.getEntries()) gc.push([e.startTime, e.duration, e.detail.kind]);
        });
        observer.observe({ entryTypes: ["gc"] });
        const baseline = memory();
        for (let j = 0; j < 20; j++) save("NTES", ...fixtures[j * 5][0]);
        await wait(10);
        metrics.archive.length = metrics.transaction.length = 0;
        const mem = [memory()],
            saves = [],
            loop = monitorEventLoopDelay({ resolution: 1 });
        const cpu = process.cpuUsage(),
            start = now(),
            startUTC = Date.now();
        loop.enable();
        for (let j = 0; j < n; j++) {
            // Same ordered workload for every trial. Twenty-five saves in each local sync batch.
            const fixture = fixtures[(j * 47) % 120];
            const version = Math.floor((j + 120) / 240) % 2;
            const args = fixture[version];
            const m = (metrics.current = { encode: 0, provider: 0, merged: 0, stops: args[1].stops.length });
            const t = now(),
                a = process.threadCpuUsage?.();
            save("NTES", ...args);
            const elapsed = process.threadCpuUsage?.(a);
            m.start = t;
            m.total = now() - t;
            m.cpu = elapsed ? (elapsed.user + elapsed.system) / 1000 : null;
            m.tx = metrics.transaction.at(-1);
            saves.push(m);
            await new Promise(resolve => setImmediate(resolve));
            m.loop = now() - t;
            if (j % 25 === 24) mem.push(memory());
        }
        const ms = now() - start,
            usage = process.cpuUsage(cpu);
        loop.disable();
        Atomics.store(signal, 0, 1);
        Atomics.notify(signal, 0);
        const [reads] = await completed;
        await wait(15);
        observer.disconnect();
        const peakKiB = process.resourceUsage().maxRSS;
        for (const m of saves)
            m.gc = gc.reduce(
                (sum, [t, d]) => sum + Math.max(0, Math.min(t + d, m.start + m.total) - Math.max(t, m.start)),
                0,
            );
        const state = use(work.consensus, db => {
            check(db);
            assert.ok(audit(db).every(g => !g.invalid_payload));
            const row = db.prepare("SELECT count(*) n, sum(typeof(payload)='blob') blobs FROM history").get();
            assert.equal(row.blobs, mode === "text" ? 0 : row.n);
            return row;
        });
        use(work.information, check);
        assert.equal(saves.length, metrics.transaction.length);
        assert.equal(
            metrics.archive.length,
            saves.reduce((s, m) => s + m.provider + m.merged, 0),
        );
        return {
            mode,
            startUTC,
            start,
            ms,
            cpuPct: (usage.user + usage.system) / 10 / ms,
            baseline,
            mem,
            peakKiB,
            gc,
            saves,
            ...reads,
            state,
            lagMax: loop.max / 1e6,
        };
    } finally {
        work.close();
    }
}
async function launch() {
    const work = workspace();
    const out = fs.mkdtempSync(join(tmpdir(), "rail-validation-"));
    console.log(out);
    try {
        work.seed();
        const before = fs.statSync(work.consensus).size;
        const forward = work.migrate("forward");
        console.log({ before, forward });
        const plan = [];
        for (let i = 0; i < 10; i++) {
            const order = ["text", "frame", "prepare"];
            for (let j = 2; j > 0; j--) {
                const k = randomInt(j + 1);
                [order[j], order[k]] = [order[k], order[j]];
            }
            plan.push(...order);
        }
        fs.writeFileSync(
            join(out, "plan.json"),
            JSON.stringify({ before, forward, plan, node: process.version, sqlite: process.versions.sqlite }),
        );
        const volume = out.slice(0, 2);
        const monitor = spawn(
            "typeperf",
            [
                "\\LogicalDisk(" + volume + ")\\Avg. Disk sec/Read",
                "\\LogicalDisk(" + volume + ")\\Avg. Disk sec/Write",
                "\\System\\Processor Queue Length",
                "\\System\\Context Switches/sec",
                "\\Processor(_Total)\\% Processor Time",
                "-si",
                "1",
            ],
            { windowsHide: true },
        );
        monitor.stdout.on("data", chunk => fs.appendFileSync(join(out, "os.csv"), chunk));
        try {
            for (const [i, mode] of plan.entries()) {
                const child = spawn(
                    process.execPath,
                    [__filename, work.dir, mode, "1000", join(out, i + ".gz")],
                    { stdio: "inherit", windowsHide: true },
                );
                // Async parent drains the OS counter pipe while children run sequentially.
                const [code] = await once(child, "exit");
                assert.equal(code, 0);
                console.log(i + 1, mode, new Date().toISOString());
            }
        } finally {
            monitor.kill();
        }
    } finally {
        work.close();
    }
}
if (!isMainThread) reader();
else if (process.argv.length === 2) launch();
else
    trial(process.argv[2], process.argv[3], Number(process.argv[4])).then(r =>
        fs.writeFileSync(process.argv[5], gzipSync(JSON.stringify(r)), { flag: "wx" }),
    );
