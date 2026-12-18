"use strict";
// Read local performance samples. No database or application access.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { gunzipSync } = require("node:zlib");
const assert = require("node:assert/strict");
const MiB = 1024 ** 2;
function stats(series) {
    const values = series.slice().sort((a, b) => a - b);
    assert.ok(values.length && values.every(Number.isFinite));
    return {
        n: values.length,
        ...Object.fromEntries(
            [50, 95, 99, 100].map(p => ["p" + p, values[Math.ceil((values.length * p) / 100) - 1]]),
        ),
    };
}
const median = values => stats(values).p50;
const sum = values => values.reduce((a, b) => a + b, 0);
function memory(r) {
    const steady = r.mem.slice(10);
    const mid = (samples, key) => median(samples.map(m => m[key])) / MiB;
    const growth = key => mid(r.mem.slice(-5), key) - mid(r.mem.slice(1, 6), key);
    return {
        baseline: r.baseline.rss / MiB,
        steady: mid(steady, "rss"),
        peak: r.peakKiB / 1024,
        heap: mid(steady, "heapUsed"),
        heapCapacity: mid(steady, "heapTotal"),
        external: mid(steady, "external"),
        buffers: mid(steady, "arrayBuffers"),
        deltaRSS: growth("rss"),
        deltaHeap: growth("heapUsed"),
        deltaExternal: growth("external"),
        deltaBuffers: growth("arrayBuffers"),
    };
}
function host(samples) {
    if (!samples.length) return null;
    return Object.fromEntries(
        ["diskReadMs", "diskWriteMs", "queue", "switchesPerSec", "systemCpu"].map(k => [
            k,
            stats(samples.map(s => s[k])),
        ]),
    );
}
function summarize(trials, os) {
    const saves = trials.flatMap(t => t.saves);
    const reads = trials.flatMap(t => t.readings.filter(r => r[0] >= t.startUTC && r[0] < t.startUTC + t.ms));
    const gc = trials.flatMap(t => t.gc.filter(([start]) => start >= t.start && start < t.start + t.ms));
    const samples = trials.flatMap(t => os.filter(s => s.end >= t.startUTC && s.end < t.startUTC + t.ms));
    const slow = saves.filter(s => s.total >= 160);
    const mem = trials.map(memory);
    const worst = saves.reduce((a, b) => (a.total > b.total ? a : b));
    const duration = sum(trials.map(t => t.ms));
    const worstTrial = trials.find(t => t.saves.includes(worst));
    const slowHost = [],
        otherHost = [];
    for (const s of samples) {
        const trial = trials.find(t => t.startUTC <= s.end && s.end < t.startUTC + t.ms);
        const slowDuring = trial.saves.some(
            m =>
                m.total >= 160 &&
                m.start - trial.start + trial.startUTC <= s.end &&
                m.start - trial.start + trial.startUTC + m.total > s.previous,
        );
        (slowDuring ? slowHost : otherHost).push(s);
    }
    const by = series =>
        Object.fromEntries(
            ["total", "begin", "tx", "commit", "encode", "loop", "cpu", "gc"].map(k => [
                k,
                series[0][k] === null ? null : stats(series.map(s => s[k])),
            ]),
        );
    const unchanged = saves.filter(s => !s.provider && !s.merged);
    const changed = saves.filter(s => s.provider || s.merged);
    return {
        trials: trials.length,
        ms: duration,
        perSecond: (saves.length * 1000) / duration,
        save: by(saves),
        unchanged: stats(unchanged.map(s => s.total)),
        changed: stats(changed.map(s => s.total)),
        provider: saves.filter(s => s.provider).length,
        consensus: saves.filter(s => s.merged).length,
        both: saves.filter(s => s.provider && s.merged).length,
        stops: stats(saves.map(s => s.stops)),
        minStops: Math.min(...saves.map(s => s.stops)),
        encodeChanged: stats(changed.map(s => s.encode)),
        api: stats(reads.map(s => s[1])),
        historyGet: stats(reads.map(s => s[2])),
        decode: stats(reads.map(s => s[3])),
        busyReads: sum(trials.map(t => t.busy)),
        cpuPct: sum(trials.map(t => t.ms * t.cpuPct)) / duration,
        gc: stats(gc.map(x => x[1])),
        gcMs: sum(gc.map(x => x[1])),
        loopMonitorMaximum: Math.max(...trials.map(t => t.lagMax)),
        memoryMiB: Object.fromEntries(Object.keys(mem[0]).map(k => [k, median(mem.map(m => m[k]))])),
        maxPeakMiB: Math.max(...mem.map(m => m.peak)),
        slow: slow.length ? by(slow) : null,
        trialsWithSlow: trials.filter(t => t.saves.some(s => s.total >= 160)).length,
        slowCommit90: slow.filter(s => s.commit >= s.total * 0.9).length,
        slowAnyGC: slow.filter(s => s.gc > 0).length,
        slowUnchanged: slow.filter(s => !s.merged && !s.provider).length,
        slowWithGCOver10ms: slow.filter(s => s.gc > 10).length,
        worst: { ...worst, trial: worstTrial.index, ordinal: worstTrial.saves.indexOf(worst) + 1 },
        host: host(samples),
        hostOverlappingSlow: host(slowHost),
        hostOther: host(otherHost),
    };
}
function counters(csv) {
    // Use the benchmark host's local time zone when importing typeperf output.
    let previous;
    const result = [];
    for (const line of csv.split(/\r?\n/)) {
        if (!/^"\d/.test(line)) continue;
        const [stamp, read, write, queue, switches, cpu] = line.replaceAll('"', "").split(",");
        const end = Date.parse(stamp);
        if (
            previous &&
            Number.isFinite(end) &&
            [read, write, queue, switches, cpu].every(v => v && v.trim() && Number.isFinite(+v))
        )
            result.push({
                previous,
                end,
                diskReadMs: read * 1000,
                diskWriteMs: write * 1000,
                queue: +queue,
                switchesPerSec: +switches,
                systemCpu: +cpu,
            });
        previous = end;
    }
    return result;
}
function tails(trials, os) {
    const events = [];
    for (const trial of trials) {
        for (const [i, m] of trial.saves.entries()) {
            if (m.total < 160) continue;
            const begin = trial.startUTC + m.start - trial.start;
            const end = begin + m.total;
            const relevant = os.filter(s => s.previous < end && s.end >= begin);
            events.push({
                trial: trial.index,
                mode: trial.mode,
                save: i + 1,
                ...m,
                hostSamples: relevant.length,
                hostDiskWriteMs: relevant.map(s => s.diskWriteMs),
                hostDiskReadMs: relevant.map(s => s.diskReadMs),
                hostQueue: relevant.map(s => s.queue),
                hostSwitches: relevant.map(s => s.switchesPerSec),
                overlappingReaderCalls: trial.readings.filter(
                    ([at, api, get, decode]) => at >= begin && at - api - get - decode <= end,
                ).length,
            });
        }
    }
    return events;
}
function analyze(dir) {
    const plan = JSON.parse(readFileSync(join(dir, "plan.json")));
    const os = counters(readFileSync(join(dir, "os.csv"), "utf8"));
    const trials = plan.plan.map((mode, i) => {
        const t = JSON.parse(gunzipSync(readFileSync(join(dir, i + ".gz"))));
        assert.equal(t.mode, mode);
        assert.equal(t.saves.length, 1000);
        assert.equal(t.mem.length, 41);
        assert.equal(
            t.state.n,
            plan.forward.verified + t.saves.reduce((n, s) => n + s.provider + s.merged, 0),
        );
        assert.ok(t.saves.some(m => m.stops < 10) && t.saves.some(m => m.stops > 40));
        assert.ok(t.saves.some(m => m.provider && m.merged) && t.saves.some(m => !m.provider && !m.merged));
        assert.equal(t.state.blobs, mode === "text" ? 0 : t.state.n);
        assert.ok(t.readings.length > 0);
        t.index = i + 1;
        return t;
    });
    const perTrial = trials.map(t => ({
        index: t.index,
        mode: t.mode,
        rows: t.state.n,
        ...summarize([t], os),
    }));
    const pooled = {};
    for (const mode of ["text", "frame", "prepare"]) {
        const group = trials.filter(t => t.mode === mode);
        assert.equal(group.length, 10);
        pooled[mode] = summarize(group, os);
        assert.ok(pooled[mode].host);
    }
    const base = pooled.text;
    for (const p of Object.values(pooled)) {
        p.changePct = {
            throughput: 100 * (p.perSecond / base.perSecond - 1),
            p95: 100 * (p.save.total.p95 / base.save.total.p95 - 1),
            p99: 100 * (p.save.total.p99 / base.save.total.p99 - 1),
            rss: 100 * (p.memoryMiB.steady / base.memoryMiB.steady - 1),
        };
    }
    // Keep all runs in the primary decision. Check sensitivity to entire randomized blocks.
    const sensitivity = [];
    for (let block = 0; block < 10; block++) {
        const retained = trials.filter(t => Math.floor((t.index - 1) / 3) !== block);
        const values = {};
        for (const mode of ["text", "frame", "prepare"]) {
            const runs = retained.filter(t => t.mode === mode);
            const full = stats(runs.flatMap(t => t.saves.map(m => m.total)));
            values[mode] = { rate: (full.n * 1000) / sum(runs.map(t => t.ms)), p95: full.p95, p99: full.p99 };
        }
        sensitivity.push({ omittedBlock: block + 1, ...values });
    }
    return { plan, pooled, perTrial, sensitivity, tails: tails(trials, os) };
}
if (require.main === module)
    console.log(
        JSON.stringify(analyze(process.argv[2]), (key, x) => (typeof x === "number" ? +x.toFixed(6) : x), 2),
    );
module.exports = { analyze, summarize, counters, stats };
