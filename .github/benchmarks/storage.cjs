"use strict";
const { copy, work, size, timed, measure } = require("./compression.cjs");
const fs = require("node:fs");
const os = require("node:os");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { Worker, isMainThread, workerData } = require("node:worker_threads");
const assert = require("node:assert/strict");
function monitor() {
  const { file, signal } = workerData;
  Atomics.store(signal, 0, 1);
  while (Atomics.load(signal, 0) === 1) {
    const bytes =
      size(file + "-journal") + size(file + "-wal") + size(file + "-shm");
    Atomics.store(signal, 1, Math.max(bytes, signal[1]));
    Atomics.wait(signal, 0, 1, 2);
  }
}
function checkpoint(db) {
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
}
function allocation(db, file) {
  checkpoint(db);
  return {
    bytes: size(file),
    free: db.prepare("PRAGMA freelist_count").get().freelist_count,
    page: db.prepare("PRAGMA page_size").get().page_size,
  };
}
function compact(file, name, vacuum) {
  const db = new DatabaseSync(file);
  const before = allocation(db, file);
  const signal = new Int32Array(new SharedArrayBuffer(8));
  const observer = new Worker(__filename, { workerData: { file, signal } });
  while (!signal[0]) Atomics.wait(signal, 0, 0, 10);
  const cost = measure(() => {
    if (vacuum) db.exec("VACUUM");
  });
  Atomics.store(signal, 0, 2);
  const after = allocation(db, file);
  const growth = {};
  const writes = measure(() => {
    db.exec("BEGIN IMMEDIATE");
    for (const [owner, table] of work) {
      if (owner !== name) continue;
      const fields = db
        .prepare("PRAGMA table_info(" + table + ")")
        .all()
        .map((r) => r.name);
      const key =
        table === "station_timetable"
          ? "station"
          : table === "history"
            ? "id"
            : "train_no";
      const rows = db.prepare("SELECT count(*) n FROM " + table).get().n;
      const values = fields.map((f) =>
        f === key ? (key === "id" ? "NULL" : "'~'||" + f) : f,
      );
      growth[table] = db
        .prepare(
          "INSERT INTO " +
            table +
            " SELECT " +
            values.join(",") +
            " FROM " +
            table +
            " ORDER BY rowid LIMIT ?",
        )
        .run(Math.ceil(rows * 0.02)).changes;
    }
    db.exec("COMMIT");
  });
  const end = allocation(db, file);
  db.close();
  return {
    name,
    vacuum,
    before,
    after,
    cost,
    peakSidecar: signal[1],
    growth,
    writes,
    end,
  };
}
function indexTrial(file, columns, round) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL");
  const before = allocation(db, file);
  const sql =
    "SELECT count(*) saved, max(checked_at) scannedAt FROM train_status WHERE start_date=?";
  const dates = db
    .prepare("SELECT DISTINCT start_date FROM train_status ORDER BY start_date")
    .all()
    .map((r) => r.start_date);
  const expected = dates.map((d) => db.prepare(sql).get(d));
  if (columns) db.exec("CREATE INDEX phase3 ON train_status(" + columns + ")");
  const after = allocation(db, file);
  const indexBytes = db
    .prepare("SELECT coalesce(sum(pgsize),0) n FROM dbstat WHERE name='phase3'")
    .get().n;
  const plan = db
    .prepare("EXPLAIN QUERY PLAN " + sql)
    .all(dates[0])
    .map((r) => r.detail);
  const query = db.prepare(sql);
  assert.deepEqual(
    dates.map((d) => query.get(d)),
    expected,
  );
  const read = timed(120, (i) => query.get(dates[i % dates.length]));
  const rows = db.prepare(
    "SELECT * FROM train_status ORDER BY rowid LIMIT 3000",
  );
  rows.setReturnArrays(true);
  const data = rows.all();
  const save = db.prepare(
    "INSERT OR IGNORE INTO train_status VALUES(?,?,?,?,?,?,?,?,?,?,?)",
  );
  const change = db.prepare(
    "UPDATE train_status SET checked_at=? WHERE train_no=? AND start_date=?",
  );
  const norm = db.prepare(
    "INSERT OR IGNORE INTO normalized_status VALUES(?,?,'[]')",
  );
  const scan = db.prepare(
    "INSERT INTO scan(start_date,train_no,state,attempts) VALUES(?,?,'pending',0)",
  );
  const done = db.prepare(
    "UPDATE scan SET state='done',error=NULL,attempts=attempts+1 WHERE start_date=? AND train_no=?",
  );
  const days = dates.slice(0, 3);
  assert.equal(days.length, 3);
  for (let i = 0; i < 3000; i++) {
    data[i][0] = "~" + String(1000 + Math.floor(i / 3));
    data[i][1] = days[i % 3];
  }
  db.exec("BEGIN");
  for (let i = 0; i < 500; i++) scan.run(days[0], data[i * 3][0]);
  db.exec("COMMIT");
  checkpoint(db);
  const sync = timed(500, (i) => {
    db.exec("BEGIN IMMEDIATE");
    const no = data[i * 3][0];
    for (let j = i * 3; j < i * 3 + 3; j++)
      assert.equal(save.run(...data[j]).changes, 1);
    for (const d of days) norm.run(d, no);
    done.run(days[0], no);
    db.exec("COMMIT");
  });
  db.exec("BEGIN");
  const insert = timed(1500, (i) =>
    assert.equal(save.run(...data[i + 1500]).changes, 1),
  );
  db.exec("COMMIT;BEGIN");
  const update = timed(1500, (i) =>
    assert.equal(
      change.run("2027-01-01T12:00:00.000Z", data[i][0], data[i][1]).changes,
      1,
    ),
  );
  db.exec("COMMIT");
  db.close();
  return {
    round,
    columns,
    before,
    after,
    indexBytes,
    plan,
    dateCount: dates.length,
    read,
    sync,
    rowsPerSec: 1500000 / sync.ms,
    insert,
    update,
    peakKiB: process.resourceUsage().maxRSS,
  };
}
function main() {
  const dir = fs.mkdtempSync(join(os.tmpdir(), "railsize-"));
  try {
    for (const name of new Set(work.map((w) => w[0]))) {
      const source = join(dir, name);
      copy(name, source);
      function run(fn) {
        const file = join(dir, "trial" + ++trial + ".db");
        fs.copyFileSync(source, file);
        console.log(JSON.stringify(fn(file)));
        fs.unlinkSync(file);
      }
      let trial = 0;
      for (const v of [false, true]) run((f) => compact(f, name, v));
      if (name === "ntes-exceptions") {
        const options = ["", "start_date", "start_date,checked_at"];
        for (let round = 0; round < 3; round++) {
          for (const cols of options) run((f) => indexTrial(f, cols, round));
          options.push(options.shift());
        }
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
if (isMainThread) main();
else monitor();
