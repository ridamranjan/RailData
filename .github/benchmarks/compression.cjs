"use strict";
// Offline experiment. Only copy stable main files with empty journals.
// No application modules are loaded, and SQLite only opens scratch files.
const fs = require("node:fs");
const os = require("node:os");
const { join, resolve } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const z = require("node:zlib");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const work = [
  ["train-information", "train_information", "payload"],
  ["train-information", "provider_schedules", "schedule"],
  ["train-information", "train_comparisons", "metadata"],
  ["train-consensus", "schedules", "payload"],
  ["train-consensus", "history", "payload"],
  ["station-timetable", "station_timetable", "payload"],
  ["ntes-exceptions", "train_status"],
];
const codecs = {
  text: [(s) => s, (s) => s],
  ...Object.fromEntries(
    [1, 6].flatMap((level) => [
      ["deflate" + level, [(b) => z.deflateSync(b, { level }), z.inflateSync]],
      ["gzip" + level, [(b) => z.gzipSync(b, { level }), z.gunzipSync]],
    ]),
  ),
  ...Object.fromEntries(
    [2, 5].map((level) => [
      "brotli" + level,
      [
        (b) =>
          z.brotliCompressSync(b, {
            params: { [z.constants.BROTLI_PARAM_QUALITY]: level },
          }),
        z.brotliDecompressSync,
      ],
    ]),
  ),
  ...Object.fromEntries(
    (z.zstdCompressSync ? [1, 3, 6] : []).map((level) => [
      "zstd" + level,
      [
        (b) =>
          z.zstdCompressSync(b, {
            params: { [z.constants.ZSTD_c_compressionLevel]: level },
          }),
        z.zstdDecompressSync,
      ],
    ]),
  ),
};
const size = (file) => fs.statSync(file, { throwIfNoEntry: false })?.size || 0;
function copy(name, dest) {
  const source = resolve(
    __dirname,
    "../../RailData/database",
    name + ".sqlite",
  );
  function state() {
    for (const suffix of ["-wal", "-journal"])
      assert.equal(
        size(source + suffix),
        0,
        "Active journal, use a stable snapshot",
      );
    const { size: bytes, mtimeNs } = fs.statSync(source, { bigint: true });
    return [bytes, mtimeNs];
  }
  const before = state();
  fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
  assert.deepEqual(state(), before, "Source changed during copy");
}
function measure(fn) {
  const cpu = process.cpuUsage(),
    start = performance.now();
  fn();
  const ms = performance.now() - start,
    { user, system } = process.cpuUsage(cpu);
  return {
    ms,
    cpuMs: (user + system) / 1000,
    cpuPct: (user + system) / 10 / ms,
  };
}
function stats(times) {
  times.sort((a, b) => a - b);
  return {
    median: times[Math.floor(times.length / 2)],
    p95: times[Math.floor(times.length * 0.95)],
    mean: times.reduce((a, b) => a + b, 0) / times.length,
  };
}
function timed(count, fn) {
  const times = [];
  const cost = measure(() => {
    for (let i = 0; i < count; i++) {
      const start = performance.now();
      fn(i);
      times.push(performance.now() - start);
    }
  });
  return { ...stats(times), ...cost };
}
function trial(dir, i, codec) {
  const [, table, col] = work[i],
    file = join(dir, "trial.db");
  assert.equal(fs.existsSync(file), false, "Expected a new scratch database");
  const src = new DatabaseSync(join(dir, work[i][0]), { readOnly: true });
  const schema = src
    .prepare(
      "SELECT sql FROM sqlite_schema WHERE tbl_name=? AND sql IS NOT NULL ORDER BY type DESC",
    )
    .all(table)
    .map((r) => r.sql)
    .join(";");
  const q = src.prepare("SELECT * FROM " + table + " ORDER BY rowid");
  q.setReturnArrays(true);
  const idx = q.columns().findIndex((c) => c.name === col),
    rows = q.all();
  const orig = src
    .prepare(
      "SELECT sum(length(cast(" + col + " AS BLOB))) bytes FROM " + table,
    )
    .get().bytes;
  src.close();
  const db = new DatabaseSync(file);
  const raw = codec === "text";
  db.exec(
    raw
      ? schema
      : schema.replace(
          new RegExp(
            col + " TEXT( NOT NULL)?( CHECK\\(json_valid\\(" + col + "\\)\\))?",
            "i",
          ),
          col + " BLOB$1",
        ),
  );
  const insert = db.prepare(
    "INSERT INTO " +
      table +
      " VALUES(" +
      rows[0].map(() => "?").join(",") +
      ")",
  );
  const [encode, decode] = codecs[codec];
  const n = rows.length,
    inputs = rows.map((r) => Buffer.from(r[idx]));
  assert.equal(
    inputs.reduce((s, b) => s + b.length, 0),
    orig,
  );
  let bytes = 0;
  const encoded = [];
  const compression = measure(() => {
    for (const input of inputs) {
      const value = encode(input);
      encoded.push(value);
      bytes += value.length;
    }
  });
  const decompression = measure(() => {
    for (const value of encoded) decode(value);
  });
  for (let k = 0; k < n; k++) assert.ok(decode(encoded[k]).equals(inputs[k]));
  encoded.length = 0;
  global.gc();
  const write = measure(() => {
    db.exec("BEGIN");
    for (const row of rows) {
      const values = row.slice();
      if (!raw) values[idx] = encode(Buffer.from(row[idx]));
      insert.run(...values);
    }
    db.exec("COMMIT");
  });
  const query = db.prepare("SELECT * FROM " + table + " ORDER BY rowid");
  query.setReturnArrays(true);
  let checked = 0;
  for (const row of query.iterate()) {
    const restored = raw ? Buffer.from(row[idx]) : decode(row[idx]);
    assert.ok(restored.equals(inputs[checked]));
    row[idx] = rows[checked][idx];
    assert.deepEqual(row, rows[checked++]);
  }
  assert.equal(checked, n);
  const lookup = db.prepare(
    "SELECT " + col + " AS doc FROM " + table + " WHERE rowid=?",
  );
  const ids = db
    .prepare("SELECT rowid id FROM " + table + " ORDER BY rowid")
    .all();
  let seed = 42;
  function read() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const doc = lookup.get(ids[seed % n].id).doc;
    return JSON.parse(raw ? doc : decode(doc).toString());
  }
  for (let j = 0; j < 100; j++) read();
  const random = timed(1500, read);
  const batch = timed(50, () => {
    for (let j = 0; j < 50; j++) read();
  });
  db.close();
  const dbBytes = size(file);
  fs.unlinkSync(file);
  return {
    table,
    codec,
    n,
    orig,
    bytes,
    dbBytes,
    compression,
    decompression,
    write,
    random,
    batch,
    checked,
    peakKiB: process.resourceUsage().maxRSS,
  };
}
function main() {
  const dir = fs.mkdtempSync(join(os.tmpdir(), "railphase3-"));
  try {
    for (const name of new Set(work.map((w) => w[0])))
      copy(name, join(dir, name));
    console.log(
      JSON.stringify({
        node: process.version,
        sqlite: process.versions.sqlite,
        cpu: os.cpus()[0].model,
        at: new Date(),
      }),
    );
    for (const i of [4, 0, 1, 3, 2, 5])
      for (const codec of Object.keys(codecs)) {
        const out = execFileSync(
          process.execPath,
          ["--expose-gc", __filename, dir, i, codec],
          {
            encoding: "utf8",
            env: { ...process.env, RAIL_BENCH_INTERNAL: dir },
          },
        );
        console.log(out.trim());
      }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
if (require.main === module) {
  if (process.argv.length === 2) main();
  else if (
    process.send === undefined &&
    process.argv[2] === process.env.RAIL_BENCH_INTERNAL &&
    process.argv.length === 5
  )
    console.log(JSON.stringify(trial(...process.argv.slice(2))));
  else throw new Error("Run without arguments");
}
module.exports = { copy, work, size, timed, measure };
