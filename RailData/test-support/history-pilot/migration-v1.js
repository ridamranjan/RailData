"use strict";
const fs = require("node:fs");
const { join, resolve, basename } = require("node:path");
const { tmpdir } = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const { isDeepStrictEqual } = require("node:util");
const { encode, unpack, columns, records, audit } = require("./codec");

function check(db) {
    const result = db.prepare("PRAGMA integrity_check").all();
    if (
        result.length !== 1 ||
        result[0].integrity_check !== "ok" ||
        db.prepare("PRAGMA foreign_key_check").get()
    )
        throw new Error("SQLite integrity check failed");
}
function stable(file) {
    const stat = fs.lstatSync(file, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n) throw new Error("Expected a private regular file");
    for (const suffix of ["-wal", "-journal"])
        if (fs.statSync(file + suffix, { throwIfNoEntry: false })?.size)
            throw new Error("Active journal: use quiescent copies");
    return [stat.size, stat.mtimeNs, stat.ino];
}
function snapshot(source, target) {
    const state = stable(source);
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    if (!isDeepStrictEqual(state, stable(source))) throw new Error("Source changed during copy");
}
function verify(source, destination, kind) {
    const old = new DatabaseSync(source, { readOnly: true });
    try {
        const next = new DatabaseSync(destination, { readOnly: true });
        try {
            check(next);
            const schema = "SELECT type,name,sql FROM sqlite_schema ORDER BY type,name";
            if (!isDeepStrictEqual(old.prepare(schema).all(), next.prepare(schema).all()))
                throw new Error("Schema changed");
            if (
                next
                    .prepare("SELECT 1 FROM history WHERE payload IS NOT NULL AND typeof(payload)<>?")
                    .get(kind)
            )
                throw new Error("Incomplete migration");
            const result = records(next);
            let count = 0;
            for (const original of records(old)) {
                if (!isDeepStrictEqual(original, result.next().value))
                    throw new Error("Mismatch at id " + original.id);
                count++;
            }
            if (!result.next().done) throw new Error("Unexpected extra record");
            const groups = audit(next);
            if (groups.some(g => g.invalid_payload)) throw new Error("Invalid history JSON");
            return count;
        } finally {
            next.close();
        }
    } finally {
        old.close();
    }
}

// Only anonymous, private scratch directories. No writable path argument or live DB handle.
const privateCopies = new WeakSet();
function workspace() {
    const dir = fs.mkdtempSync(join(tmpdir(), "rail-history-v1-"));
    const consensus = join(dir, "train-consensus.sqlite");
    const information = join(dir, "train-information.sqlite");
    const backups = new Map();
    function seed() {
        const origin = resolve(__dirname, "../../database");
        const files = [information, consensus].map(file => join(origin, basename(file)));
        const before = files.map(stable);
        snapshot(files[0], information);
        snapshot(files[1], consensus);
        if (!isDeepStrictEqual(before, files.map(stable))) throw new Error("Pair changed during copy");
    }
    // After process loss start in a new private workspace. Never trust a partial
    // output or discard the pre-reverse snapshot containing post-cutover IDs.
    function restartFrom(previous, direction) {
        if (!["forward", "reverse"].includes(direction)) throw new Error("Invalid direction");
        snapshot(join(previous, direction + ".original"), consensus);
        snapshot(join(previous, "train-information.sqlite"), information);
    }
    function migrate(direction, { batch = 64, afterBatch, beforeConversion, afterUpdate } = {}) {
        if (
            !["forward", "reverse"].includes(direction) ||
            !Number.isInteger(batch) ||
            batch < 1 ||
            batch > 512
        )
            throw new Error("Invalid migration options");
        const forward = direction === "forward";
        const target = forward ? "blob" : "text";
        const backup = join(dir, direction + ".original");
        if (!backups.has(direction)) {
            snapshot(consensus, backup);
            backups.set(direction, backup);
        }
        stable(consensus);
        const db = new DatabaseSync(consensus);
        try {
            check(db);
            if (db.prepare("PRAGMA encoding").get().encoding !== "UTF-8")
                throw new Error("Expected UTF-8 database");
            if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND tbl_name='history'").get())
                throw new Error("Unexpected history trigger");
            // Fault-injection hooks are scoped to the pilot's private copy.
            beforeConversion?.(db);
            // The existing non-STRICT column accepts both storage classes. IDs, indexes
            // and all metadata stay in place. A completed batch is its own checkpoint.
            const ids = db.prepare(
                "SELECT id FROM history WHERE typeof(payload) NOT IN (?, 'null') AND id>=? ORDER BY id LIMIT ?",
            );
            const get = db.prepare("SELECT " + columns + " FROM history WHERE id=?");
            for (const statement of [ids, get]) statement.setReadBigInts(true);
            const update = db.prepare("UPDATE history SET payload=? WHERE id=?");
            let cursor = -(1n << 63n);
            for (;;) {
                db.exec("BEGIN IMMEDIATE");
                let rows;
                try {
                    rows = ids.all(target, cursor, batch);
                    for (const { id } of rows) {
                        const text = unpack(get.get(id));
                        const value = forward ? encode(text) : text;
                        if (update.run(value, id).changes !== 1) throw new Error("Missing history id " + id);
                        const saved = get.get(id);
                        if (saved.kind !== target || unpack(saved) !== text)
                            throw new Error("Failed readback at id " + id);
                        afterUpdate?.(id);
                        cursor = id;
                    }
                    db.exec("COMMIT");
                } catch (error) {
                    // SQLITE_FULL can roll back automatically. Preserve its diagnostic.
                    if (db.isTransaction !== false) {
                        try {
                            db.exec("ROLLBACK");
                        } catch (rollback) {
                            if (!/no transaction is active/i.test(rollback.message)) {
                                throw new AggregateError([error, rollback], "Migration and rollback failed", {
                                    cause: rollback,
                                });
                            }
                        }
                    }
                    throw error;
                }
                if (!rows.length) break;
                afterBatch?.(cursor);
            }
            db.exec("VACUUM");
        } finally {
            db.close();
        }
        const verified = verify(backup, consensus, target);
        return { verified, bytes: fs.statSync(consensus).size };
    }
    const work = Object.freeze({
        dir,
        consensus,
        information,
        seed,
        restartFrom,
        migrate,
        close() {
            privateCopies.delete(work);
            fs.rmSync(dir, { recursive: true, force: true });
        },
    });
    privateCopies.add(work);
    return work;
}
module.exports = { workspace, check, isPrivate: work => privateCopies.has(work) };
