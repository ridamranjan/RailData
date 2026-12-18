"use strict";

// Offline document comparison. Only aggregate counts and byte sizes leave this process.
const { DatabaseSync } = require("node:sqlite");
const { join } = require("node:path");
const { readdirSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { deflateRawSync, inflateRawSync } = require("node:zlib");
const assert = require("node:assert/strict");

const folder = join(__dirname, "../database");
const quote = name => '"' + name.replaceAll('"', '""') + '"';
const { decode } = require("./history-pilot/codec");
const fields = new Set(["data", "payload", "metadata", "schedule", "providers", "sources"]);
const documents = new Map();
const history = { versions: 0, bases: 0, raw: 0, compressed: 0, incremental: 0 };

// Compare independent compression with an experimental previous-version patch in memory.
// Keep common prefix/suffix lengths as two uint32 values. Never cross a provider boundary.
function measureVersion(row, bytes, previous) {
    const key = JSON.stringify([row.provider, row.train_no]);
    const prior = previous.get(key);
    const compressed = deflateRawSync(bytes);
    assert.ok(inflateRawSync(compressed).equals(bytes));
    history.versions++;
    history.raw += bytes.length;
    history.compressed += compressed.length;
    if (!prior) {
        history.bases++;
        history.incremental += compressed.length;
    } else {
        let prefix = 0,
            suffix = 0;
        const limit = Math.min(bytes.length, prior.length);
        while (prefix < limit && bytes[prefix] === prior[prefix]) prefix++;
        while (suffix < limit - prefix && bytes.at(-1 - suffix) === prior.at(-1 - suffix)) suffix++;
        const patch = deflateRawSync(bytes.subarray(prefix, bytes.length - suffix));
        const restored = Buffer.concat([
            prior.subarray(0, prefix),
            inflateRawSync(patch),
            prior.subarray(prior.length - suffix),
        ]);
        assert.ok(restored.equals(bytes));
        history.incremental += patch.length + 8;
    }
    previous.set(key, bytes);
}

function measureColumn(db, file, table, field, columns) {
    const label = [file, table, field].join("/");
    const versions = file === "train-consensus.sqlite" && table === "history" && field === "payload";
    const previous = new Map();
    const selected = [field, ...["provider", "train_no"].filter(name => columns.includes(name))];
    const query = db.prepare(`SELECT ${selected.map(quote).join(",")} FROM ${quote(table)}
        WHERE ${quote(field)} IS NOT NULL ${versions ? "ORDER BY id" : ""}`);
    const local = new Map(),
        sizes = [],
        overlaps = new Map();
    let total = 0,
        repeatedBytes = 0,
        crossProvider = 0,
        large = 0;
    for (const row of query.iterate()) {
        const bytes = Buffer.from(versions ? decode(row[field]) : row[field]);
        const hash = createHash("sha256").update(bytes).digest("hex");
        sizes.push(bytes.length);
        total += bytes.length;
        if (bytes.length > 65536) large++;
        if (versions) measureVersion(row, bytes, previous);
        if (local.has(hash)) {
            repeatedBytes += bytes.length;
            if (row.provider && local.get(hash) !== row.provider) crossProvider++;
        } else local.set(hash, row.provider);
        const first = documents.get(hash);
        if (!first) documents.set(hash, label);
        else if (first !== label) {
            const match = overlaps.get(first) ?? { rows: 0, bytes: 0 };
            match.rows++;
            match.bytes += bytes.length;
            overlaps.set(first, match);
        }
    }
    sizes.sort((a, b) => a - b);
    console.log(
        label,
        JSON.stringify({
            rows: sizes.length,
            total,
            p95: sizes[Math.ceil(sizes.length * 0.95) - 1],
            max: sizes.at(-1),
            large,
            repeats: sizes.length - local.size,
            repeatedBytes,
            crossProvider,
            matchingEarlierColumns: Object.fromEntries(overlaps),
        }),
    );
}

for (const file of readdirSync(folder)
    .filter(name => /\.(sqlite|db)$/i.test(name))
    .sort()) {
    const db = new DatabaseSync(join(folder, file), { readOnly: true });
    try {
        db.exec("BEGIN");
        const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all();
        for (const { name } of tables) {
            const columns = db
                .prepare("PRAGMA table_info(" + quote(name) + ")")
                .all()
                .map(c => c.name);
            for (const field of columns.filter(c => fields.has(c)))
                measureColumn(db, file, name, field, columns);
        }
    } finally {
        db.close();
    }
}
console.log("History bytes excluding database overhead", JSON.stringify(history));
