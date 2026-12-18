"use strict";
// Local load model, no server or provider involved.
const {
  isMainThread,
  workerData,
  Worker,
  parentPort,
} = require("node:worker_threads");
const { copy, measure } = require("./compression.cjs");
const { DatabaseSync } = require("node:sqlite");

const { join } = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
function summary(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return {
    n: values.length,
    median: sorted[Math.floor(values.length / 2)],
    p95: sorted[Math.floor(0.95 * values.length)],
    max: sorted.at(-1),
  };
}
function writer() {
  const { file, signal } = workerData;
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=5000");
  const rows = db.prepare("SELECT * FROM history ORDER BY id LIMIT 1000").all();
  const put = db.prepare(
    "INSERT INTO history(train_no,provider,fetched_at,replaced_at,payload) VALUES(?,?,?,?,?)",
  );
  Atomics.store(signal, 0, 1);
  while (signal[0] === 1) Atomics.wait(signal, 0, 1, 100);
  const times = [];
  for (let i = 0; i < 100; i++) {
    const start = performance.now();
    db.exec("BEGIN IMMEDIATE");
    for (let j = 0; j < 10; j++) {
      const row = rows[10 * i + j];
      put.run(
        row.train_no,
        row.provider,
        row.fetched_at,
        row.replaced_at,
        row.payload,
      );
    }
    db.exec("COMMIT");
    times.push(performance.now() - start);
  }
  Atomics.store(signal, 0, 3);
  db.close();
  parentPort.postMessage(summary(times));
}
async function load(file, width, concurrent) {
  const db = new DatabaseSync(file, { readOnly: true });
  db.exec("PRAGMA busy_timeout=5000");
  const keys = db
    .prepare("SELECT train_no FROM schedules ORDER BY train_no")
    .all();
  const get = db.prepare("SELECT payload FROM schedules WHERE train_no=?");
  let pos = 0;
  function request() {
    for (let k = 0; k < 4; k++) {
      const key = keys[(pos++ * 719) % keys.length].train_no;
      JSON.parse(get.get(key).payload);
    }
  }
  for (let i = 0; i < 50; i++) request();
  const signal = new Int32Array(new SharedArrayBuffer(4));
  let result;
  if (concurrent) {
    const worker = new Worker(__filename, { workerData: { file, signal } });
    result = new Promise((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
    });
    while (!signal[0]) await new Promise((r) => setTimeout(r, 5));
    Atomics.store(signal, 0, 2);
    Atomics.notify(signal, 0);
  }
  const service = [],
    completion = [];
  let overlap = 0;
  const elapsed = measure(() => {
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      for (let j = 0; j < width; j++) {
        if (signal[0] === 2) overlap++;
        const before = performance.now();
        request();
        service.push(performance.now() - before);
        completion.push(performance.now() - start);
      }
    }
  });
  db.close();
  console.log(
    JSON.stringify({
      width,
      concurrent,
      overlap,
      service: summary(service),
      completion: summary(completion),
      elapsed,
      writer: await result,
    }),
  );
}
async function main() {
  const dir = fs.mkdtempSync(join(os.tmpdir(), "railbursts-"));
  try {
    const source = join(dir, "source");
    copy("train-consensus", source);
    for (const width of [16, 64])
      for (const concurrent of [false, true]) {
        const file = join(dir, String(width) + concurrent);
        fs.copyFileSync(source, file);
        await load(file, width, concurrent);
      }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
if (isMainThread) main();
else writer();
