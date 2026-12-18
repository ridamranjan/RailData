"use strict";
const fs = require("node:fs");
const os = require("node:os");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { createHash } = require("node:crypto");
const { deflateSync, inflateSync } = require("node:zlib");
const assert = require("node:assert/strict");
const { copy, size, timed, measure } = require("./compression.cjs");
const digest = (b) => createHash("sha256").update(b).digest();
function pack(text) {
  const data = Buffer.from(text),
    header = Buffer.alloc(5);
  header[0] = 1;
  header.writeUInt32BE(data.length, 1);
  return Buffer.concat([header, digest(data), deflateSync(data, { level: 6 })]);
}
function unpack(blob) {
  const frame = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
  assert.equal(frame[0], 1);
  const length = frame.readUInt32BE(1);
  assert.ok(length > 0 && length <= 16777216);
  const data = inflateSync(frame.subarray(37), { maxOutputLength: length });
  assert.equal(data.length, length);
  assert.ok(digest(data).equals(frame.subarray(5, 37)));
  return data.toString();
}
function run(src, file, compressed) {
  const db = new DatabaseSync(file);
  const schema = src
    .prepare(
      "SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type DESC",
    )
    .all();
  db.exec("BEGIN");
  for (const { name, sql } of schema)
    db.exec(
      compressed && name === "history"
        ? sql.replace("payload TEXT", "payload BLOB")
        : sql,
    );
  for (const table of ["schedules", "stops", "history"]) {
    const rows = src.prepare("SELECT * FROM " + table);
    rows.setReturnArrays(true);
    const insert = db.prepare(
      "INSERT INTO " +
        table +
        " VALUES(" +
        rows
          .columns()
          .map(() => "?")
          .join(",") +
        ")",
    );
    for (const row of rows.iterate()) {
      if (table === "history" && compressed) row[5] = pack(row[5]);
      insert.run(...row);
    }
  }
  db.exec("COMMIT;VACUUM");
  const bytes = size(file);
  const historyBytes = db
    .prepare(
      "SELECT sum(pgsize) n FROM dbstat WHERE name IN ('history','history_train')",
    )
    .get().n;
  const records = src.prepare("SELECT * FROM history ORDER BY id").all();
  const actual = db.prepare("SELECT * FROM history ORDER BY id").iterate();
  for (const row of records) {
    const result = actual.next().value;
    if (compressed) result.payload = unpack(result.payload);
    assert.deepEqual(result, row);
  }
  assert.ok(actual.next().done);
  const get = db.prepare(
    "SELECT payload FROM history WHERE train_no=? AND provider=? ORDER BY id DESC LIMIT 1",
  );
  const lookup = (i) => {
    const r = records[(i * 719) % records.length];
    const value = get.get(r.train_no, r.provider).payload;
    JSON.parse(compressed ? unpack(value) : value);
  };
  const insert = db.prepare(
    "INSERT INTO history(train_no,provider,fetched_at,replaced_at,payload) VALUES(?,?,?,?,?)",
  );
  const runs = [];
  for (let round = 0; round < 5; round++) {
    const read = timed(500, lookup);
    db.exec("BEGIN");
    const append = timed(500, (i) => {
      const r = records[((round * 500 + i) * 719) % records.length];
      insert.run(
        r.train_no,
        r.provider,
        r.fetched_at,
        r.replaced_at,
        compressed ? pack(r.payload) : r.payload,
      );
    });
    db.exec("ROLLBACK");
    runs.push({ read, append });
  }
  console.log(
    JSON.stringify({
      compressed,
      bytes,
      historyBytes,
      verified: records.length,
      runs,
    }),
  );
  db.close();
}
const dir = fs.mkdtempSync(join(os.tmpdir(), "railhistory-"));
try {
  const broken = pack("test");
  broken[5] ^= 1;
  assert.throws(() => unpack(broken));
  assert.throws(() => unpack(pack("test").subarray(0, 39)));
  const source = join(dir, "source");
  copy("train-consensus", source);
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    for (const flag of [false, true]) run(db, join(dir, String(flag)), flag);
  } finally {
    db.close();
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
