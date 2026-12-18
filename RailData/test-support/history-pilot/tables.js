"use strict";
const { readFileSync } = require("node:fs");
const { perTrial, pooled, plan } = JSON.parse(readFileSync(process.argv[2], "utf8"));
const n = x => x.toFixed(2);
const triple = r => [r.p50, r.p95, r.p99].map(n).join(" / ");
const pct = r => triple(r) + " / " + n(r.p100);
function row(...cells) {
    console.log("| " + cells.join(" | ") + " |");
}
function table(...headers) {
    console.log("");
    row(...headers);
    row("---", ...headers.slice(1).map(() => "---:"));
}
const groups = [pooled.text, pooled.frame, pooled.prepare];
console.log(
    "# History validation measurements\n\n[Decision and methods](../DATABASE-VALIDATION.md) · [Full measurements](results.json)\n",
);
console.log(
    "## Pooled performance\n\nAll values in the first table are **p50 / p95 / p99 / maximum in ms**. Each column pools 10,000 full saves or the corresponding individual events. Percentiles use nearest rank. The loop row measures the interval from starting a synchronous save through the next setImmediate, including the save. The independent event-loop monitor maximum is shown separately.",
);
table("Metric", "TEXT", "Frame", "Prepare");
const metrics = {
    "Full save": r => r.save.total,
    "No archive": r => r.unchanged,
    "With archive": r => r.changed,
    "BEGIN IMMEDIATE": r => r.save.begin,
    "Transaction through commit": r => r.save.tx,
    COMMIT: r => r.save.commit,
    "Encoding per changed save": r => r.encodeChanged,
    "Save through yield": r => r.save.loop,
    "Concurrent stored API read": r => r.api,
    "History query": r => r.historyGet,
    "History decode": r => r.decode,
    "GC event": r => r.gc,
};
for (const [label, fn] of Object.entries(metrics)) row(label, ...groups.map(r => pct(fn(r))));
table("Metric", "TEXT", "Frame", "Prepare");
for (const [label, fn] of Object.entries({
    "Saves per second": r => n(r.perSecond),
    "Concurrent reads": r => r.api.n,
    "Busy or locked reads": r => r.busyReads,
    "Process CPU %": r => n(r.cpuPct),
    "Event-loop monitor max ms": r => n(r.loopMonitorMaximum),
    "GC count / duration ms": r => r.gc.n + " / " + n(r.gcMs),
    "Saves ≥160 ms / trials affected": r => r.slow.total.n + " / " + r.trialsWithSlow,
    "Of those, ≥90% in COMMIT": r => r.slowCommit90,
    "Of those, no archive": r => r.slowUnchanged,
    "Of those, overlapping GC / >10 ms GC": r => r.slowAnyGC + " / " + r.slowWithGCOver10ms,
    "Worst save trial / ordinal": r => r.worst.trial + " / " + r.worst.ordinal,
    "Worst save BEGIN / COMMIT ms": r => n(r.worst.begin) + " / " + n(r.worst.commit),
    "Worst save encode / GC ms": r => n(r.worst.encode) + " / " + n(r.worst.gc),
}))
    row(label, ...groups.map(fn));
console.log(
    "\n## Runtime memory\n\nMiB. Median across trial values except the final row. Steady state uses samples from saves 250–1,000. Changes compare the last five sample medians with the first five after warmup. External includes ArrayBuffer memory.",
);
table("Metric", "TEXT", "Frame", "Prepare");
for (const key of Object.keys(groups[0].memoryMiB)) row(key, ...groups.map(r => n(r.memoryMiB[key])));
row("Largest runtime RSS", ...groups.map(r => n(r.maxPeakMiB)));
console.log(
    "\n## Host counters\n\nOne-second Windows counter samples. Each cell shows p95 for intervals overlapping a ≥160 ms save / p95 for all other measured intervals. Disk values are averages over an interval on the scratch volume. They cannot identify a specific process or flush.",
);
table("Counter", "TEXT", "Frame", "Prepare");
for (const k of Object.keys(groups[0].host))
    row(
        k,
        ...groups.map(r =>
            [r.hostOverlappingSlow[k].p95, r.hostOther[k].p95].map(x => x.toFixed(3)).join(" / "),
        ),
    );
console.log(
    "\n## Individual trials\n\nEach row represents 1,000 measured saves, in execution order. The full-save and transaction columns show p50 / p95 / p99 / maximum in ms. Machine-readable data includes every trial’s remaining percentiles, memory and host counters, and the individual slow saves.",
);
table("Trial", "Mode", "Full save", "Transaction", "Saves/s", "Steady RSS MiB", "≥160 ms");
for (const t of perTrial)
    row(
        t.index,
        t.mode,
        pct(t.save.total),
        pct(t.save.tx),
        n(t.perSecond),
        n(t.memoryMiB.steady),
        t.slow?.total.n || 0,
    );
console.log(
    "\n## Relative gates\n\nPercent change versus TEXT. Negative throughput means fewer saves per second. Positive latency or memory means an increase.",
);
table("Mode", "Throughput %", "p95 %", "p99 %", "RSS %");
for (const mode of ["frame", "prepare"]) {
    const changes = pooled[mode].changePct;
    row(mode, ...["throughput", "p95", "p99", "rss"].map(k => n(changes[k])));
}
console.log(
    "\nThe original Consensus file measured " +
        plan.before +
        " bytes. The verified forward copy measured " +
        plan.forward.bytes +
        " bytes.",
);
