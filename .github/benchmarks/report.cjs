"use strict";
const fs = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const read = (name) =>
  fs
    .readFileSync(join(__dirname, name + ".jsonl"), "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
const [run, ...results] = read("compression");
const history = read("history"),
  storage = read("storage"),
  bursts = read("bursts");
const mib = (n) => (n / 1048576).toFixed(2);
const pct = (a, b) => (100 - (100 * b) / a).toFixed(1);
assert.equal(results.length, 60);
assert.equal(history.length, 2);
assert.equal(storage.length, 17);
assert.equal(bursts.length, 4);
let checked = 0,
  documents = 0,
  original = 0;
const out = [
  "# Phase 3 document measurements",
  "",
  run.at + " · " + run.cpu + " · Node " + run.node + " · SQLite " + run.sqlite,
  "",
  "See [storage decisions](../../docs/DATABASE.md#storage-experiments-and-deferred-changes). All times are wall measurements unless marked CPU. Text uses no codec. Read timings include JSON parsing. Each database is a rebuilt single table with its keys and secondary indexes. The payload column alone changes. File savings use the rebuilt text control. Peak RSS covers the whole trial process, including all verification buffers.",
  "",
  "Encode and decode are full-corpus milliseconds. Read is median / p95 in microseconds. Batch is median / p95 for 50 random lookups in milliseconds. Write is microseconds per row in one committed transaction, including encoding. CPU is process milliseconds for encode / decode / write, followed by utilization for write and batch. Percentages are relative to one logical core. Short Windows CPU samples are coarse.",
  "",
];
for (const table of new Set(results.map((r) => r.table))) {
  const rows = results.filter((r) => r.table === table);
  const base = rows[0];
  assert.equal(base.codec, "text");
  assert.equal(new Set(rows.map((r) => r.codec)).size, 10);
  documents += base.n;
  original += base.orig;
  out.push(
    "## " + table,
    "",
    base.n + " documents · " + base.orig + " original UTF-8 bytes",
    "",
    "| Codec | Document bytes | SQLite MiB | Saved % | Encode ms | Decode ms | Read µs | Batch ms | Write µs | CPU ms | CPU % write / batch | Peak MiB |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  );
  for (const r of rows) {
    assert.equal(r.n, base.n);
    assert.equal(r.checked, base.n);
    assert.equal(r.orig, base.orig);
    const text = r.codec === "text";
    if (!text) checked += r.checked;
    const pair = (metric, k, places) =>
      [metric.median, metric.p95]
        .map((m) => (k * m).toFixed(places))
        .join(" / ");
    out.push(
      "| " +
        [
          r.codec,
          r.bytes,
          mib(r.dbBytes),
          pct(base.dbBytes, r.dbBytes),
          text ? "–" : Math.round(r.compression.ms),
          text ? "–" : Math.round(r.decompression.ms),
          pair(r.random, 1000, 0),
          pair(r.batch, 1, 2),
          ((1000 * r.write.ms) / r.n).toFixed(1),
          [r.compression, r.decompression, r.write]
            .map((m) => (text && m !== r.write ? "–" : Math.round(m.cpuMs)))
            .join(" / "),
          Math.round(r.write.cpuPct) + " / " + Math.round(r.batch.cpuPct),
          (r.peakKiB / 1024).toFixed(1),
        ].join(" | ") +
        " |",
    );
  }
  out.push("");
}
assert.equal(checked, 9 * documents);
assert.equal(history[1].verified, results.find((r) => r.table === "history").n);
out.push(
  checked +
    " compressed documents verified across " +
    documents +
    " source records (" +
    original +
    " source bytes).",
  "",
);
console.log(out.join("\n").trimEnd());
