"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const {
    encode,
    decode,
    LIMIT,
    records,
    exportLines,
    audit,
} = require("../../test-support/history-pilot/codec");
const { workspace, check } = require("../../test-support/history-pilot/migration-v1");
const storage = require("../../test-support/history-pilot/storage");
const normalize = require("../../src/common/trains/normalize");
const current = require("../../src/common/trains/database");
const request = require("../../src/api/v1/train-information/request");
const between = require("../../src/api/v1/trains-between-stations/request");

function scratch(t) {
    const work = workspace();
    t.after(work.close);
    t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected provider access"));
    return work;
}
function sql(file, fn) {
    const db = new DatabaseSync(file);
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
function document(name) {
    const raw = {
        trainNumber: "12345",
        trainName: name,
        runningDays: "DAILY",
        stops: [
            { name: "Start", code: "AAA", day: 1, distanceKm: 0, departure: "22:00" },
            { name: "Finish", code: "BBB", day: 2, distanceKm: 150, arrival: "01:00" },
        ],
    };
    return ["NTES", normalize(raw), raw];
}
function seed(work) {
    const save = storage(work, "text");
    save(...document("A"));
    save(...document("B"));
}
function all(work) {
    return sql(work.consensus, db => [...records(db)]);
}
function view(work) {
    const options = { databaseFile: work.information };
    return [
        request.readStored("12345", { ...options, provider: "NTES" }),
        request.readStored("12345", { ...options, provider: "Consensus" }),
        request.readComparison("12345", options),
        between("AAA", "BBB", options),
    ];
}
test("v1 independent frames preserve TEXT, exact UTF-8 bytes and null", () => {
    for (const text of ["", "नमस्ते 🚆\u0000", ' { "a":1, "a": 2 }\r\n']) {
        const frame = encode(text);
        assert.equal(frame[0], 1);
        assert.equal(frame.readUInt32BE(1), Buffer.byteLength(text));
        assert.equal(decode(text), text);
        assert.equal(decode(new Uint8Array(frame)), text);
    }
    assert.equal(encode(null), null);
    assert.equal(decode(null), null);
    assert.throws(() => encode("\ud800"), /Unicode/);
    assert.throws(() => decode(5), /storage/);
});
test("invalid checksums, streams, versions and decompression bounds fail closed", () => {
    const original = encode("x".repeat(64000));
    function damage(fn) {
        const b = Buffer.from(original);
        fn(b);
        return b;
    }
    assert.throws(() => decode(damage(b => (b[5] ^= 1))), /checksum/);
    assert.throws(() => decode(original.subarray(0, -1)), /invalid stream/);
    assert.throws(() => decode(original.subarray(0, 9)), /header/);
    assert.throws(() => decode(Buffer.concat([original, Buffer.from([0])])), /trailing/);
    assert.throws(() => decode(damage(b => (b[0] = 2))), /version/);
    for (const size of [64001, 0, 1])
        assert.throws(() => decode(damage(b => b.writeUInt32BE(size, 1))), /length/);
    assert.throws(() => decode(damage(b => b.writeUInt32BE(LIMIT + 1, 1))), /limit/);
    assert.throws(() => encode("a".repeat(LIMIT + 1)), /limit/);
});
test("interrupted batches resume in both directions with ID gaps, NULL, mixed export and new versions", t => {
    const work = scratch(t);
    seed(work);
    sql(work.consensus, db => {
        db.exec("INSERT INTO history(id,payload) VALUES(-2,NULL),(14,'  {  }  ')");
    });
    const initial = all(work);
    const stop = {
        batch: 1,
        afterBatch() {
            throw new Error("pause");
        },
    };
    assert.throws(() => work.migrate("forward", stop), /pause/);
    assert.deepEqual(all(work), initial);
    sql(work.consensus, db => {
        const types = db
            .prepare("SELECT DISTINCT typeof(payload) t FROM history")
            .all()
            .map(r => r.t);
        assert.deepEqual(types.sort(), ["blob", "null", "text"]);
        assert.ok(audit(db).every(r => !r.invalid_payload));
        const exported = [...exportLines(db)].map(line => JSON.parse(line));
        assert.deepEqual(
            exported,
            initial.map(row => ({ ...row, id: String(row.id) })),
        );
    });
    work.migrate("forward");
    assert.deepEqual(all(work), initial);
    storage(work, "frame")(...document("C"));
    sql(work.consensus, db => {
        assert.equal(db.prepare("INSERT INTO history(payload) VALUES(?)").run("null").lastInsertRowid, 17);
    });
    const extra = all(work);
    assert.equal(extra.at(-3).id, 15n);
    assert.deepEqual(extra.slice(0, initial.length), initial);
    assert.throws(() => work.migrate("reverse", stop), /pause/);
    const restarted = workspace();
    t.after(restarted.close);
    restarted.restartFrom(work.dir, "reverse");
    restarted.migrate("reverse");
    assert.deepEqual(all(restarted), extra);
    work.migrate("reverse");
    assert.deepEqual(all(work), extra);
    sql(work.consensus, db => {
        check(db);
        assert.equal(db.prepare("SELECT count(*) n FROM history WHERE typeof(payload)='blob'").get().n, 0);
        assert.equal(db.prepare("INSERT INTO history DEFAULT VALUES").run().lastInsertRowid, 18);
    });
});
test("audit and reverse refuse a damaged version and roll back its entire batch", t => {
    const work = scratch(t);
    seed(work);
    work.migrate("forward");
    sql(work.consensus, db => {
        const b = encode("{}");
        b[6] ^= 1;
        db.prepare("UPDATE history SET payload=? WHERE id=2").run(b);
        assert.throws(() => audit(db), /id 2.*checksum/);
    });
    assert.throws(() => work.migrate("reverse"), /checksum/);
    sql(work.consensus, db =>
        assert.equal(db.prepare("SELECT count(*) n FROM history WHERE typeof(payload)='blob'").get().n, 2),
    );
});
test("an archive failure atomically rolls back provider, Consensus and history", t => {
    const work = scratch(t);
    seed(work);
    work.migrate("forward");
    const old = view(work),
        before = all(work);
    sql(work.consensus, db =>
        db.exec(
            "CREATE TRIGGER abort_history BEFORE INSERT ON history WHEN NEW.provider='Consensus' BEGIN SELECT RAISE(ABORT,'injected'); END",
        ),
    );
    assert.throws(() => storage(work, "frame")(...document("C")), /injected/);
    assert.deepEqual(view(work), old);
    assert.deepEqual(all(work), before);
});
test("overlapping reader sees the prior commit and a competing writer cannot split the pair", t => {
    const work = scratch(t);
    seed(work);
    work.migrate("forward");
    const reader = new DatabaseSync(work.consensus, { readOnly: true });
    const rival = new DatabaseSync(work.information);
    try {
        reader.exec("BEGIN");
        const count = reader.prepare("SELECT count(*) n FROM history");
        assert.equal(count.get().n, 2);
        const save = storage(work, "frame", undefined, () => {
            assert.equal(count.get().n, 2);
            assert.throws(() => rival.exec("BEGIN IMMEDIATE"), /locked|busy/);
            reader.exec("COMMIT");
        });
        save(...document("C"));
        assert.equal(count.get().n, 4);
    } finally {
        reader.close();
        rival.close();
    }
});
test("preparation rechecks bytes under lock and falls back to the actual previous document", t => {
    const work = scratch(t);
    seed(work);
    work.migrate("forward");
    const replacement = JSON.stringify(document("Alternate")[2]);
    const save = storage(work, "prepare", undefined, db => {
        db.prepare("UPDATE provider_schedules SET schedule=? WHERE train_no='12345'").run(replacement);
    });
    save(...document("New"));
    assert.equal(all(work).at(-2).payload, replacement);
});
test("stored API responses stay identical across conversions, including ordinary TEXT appends", t => {
    const work = scratch(t);
    seed(work);
    const expected = view(work);
    work.migrate("forward");
    assert.deepEqual(view(work), expected);
    const [provider, result, raw] = document("Changed");
    current.save(provider, result, work.information, raw);
    const changed = view(work);
    const versions = all(work);
    work.migrate("reverse");
    assert.deepEqual(view(work), changed);
    assert.deepEqual(all(work), versions);
});
test("offline utilities inspect mixed history without treating BLOBs as invalid JSON", t => {
    const { join, dirname, resolve } = require("node:path");
    const { mkdirSync, copyFileSync } = require("node:fs");
    const { execFileSync } = require("node:child_process");
    const work = scratch(t);
    assert.throws(() => storage({ ...work }, "frame"), /scratch/);
    seed(work);
    work.migrate("forward");
    sql(work.consensus, db =>
        db.exec("INSERT INTO history(provider,payload) VALUES('fixture','{}'),('fixture',NULL)"),
    );
    for (const file of [
        "src/audit.js",
        "test-support/benchmark-storage.js",
        "test-support/history-pilot/codec.js",
    ]) {
        const dest = join(work.dir, file);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(resolve(__dirname, "../..", file), dest);
    }
    mkdirSync(join(work.dir, "database"));
    copyFileSync(work.consensus, join(work.dir, "database", "train-consensus.sqlite"));
    const run = file => execFileSync(process.execPath, [join(work.dir, file)], { encoding: "utf8" });
    const lines = run("src/audit.js")
        .split(/\r?\n/)
        .filter(line => line.startsWith("history "));
    assert.equal(lines.length, 3);
    for (const line of lines) assert.equal(JSON.parse(line.slice(8)).invalid_payload, 0);
    const measured = run("test-support/benchmark-storage.js").trim().split(/\r?\n/).at(-1);
    assert.equal(
        JSON.parse(measured.slice(measured.indexOf("{"))).raw,
        all(work).reduce((sum, row) => sum + Buffer.byteLength(row.payload ?? ""), 0),
    );
});

test("a terminated migration can restart from the preserved source in a fresh process workspace", t => {
    const { spawnSync } = require("node:child_process");
    const { join } = require("node:path");
    const { readFileSync, rmSync } = require("node:fs");
    const work = scratch(t);
    seed(work);
    const original = all(work);
    const marker = join(work.dir, "interruption.json");
    const child = spawnSync(process.execPath, [
        "-e",
        `
        const {workspace}=require(process.argv[1]);
        const fs=require("node:fs");
        const path=require("node:path");
        const trial=workspace();
        for(const file of ["train-information.sqlite","train-consensus.sqlite"])
            fs.copyFileSync(path.join(process.argv[2],file),path.join(trial.dir,file));
        fs.writeFileSync(process.argv[3],JSON.stringify(trial.dir));
        trial.migrate("forward",{batch:1,afterBatch(){process.exit(72);}});
    `,
        require.resolve("../../test-support/history-pilot/migration-v1"),
        work.dir,
        marker,
    ]);
    assert.equal(child.status, 72);
    const interrupted = JSON.parse(readFileSync(marker, "utf8"));
    const { basename, dirname } = require("node:path");
    assert.equal(dirname(interrupted), dirname(work.dir));
    assert.match(basename(interrupted), /^rail-history-v1-[a-zA-Z0-9]+$/);
    t.after(() => rmSync(interrupted, { recursive: true, force: true }));
    const resumed = workspace();
    t.after(resumed.close);
    resumed.restartFrom(interrupted, "forward");
    resumed.migrate("forward");
    assert.deepEqual(all(resumed), original);
});

// Set an SQLite allocation ceiling instead of filling the host volume.
function capPages(db, schema = "main") {
    const pages = db.prepare("PRAGMA " + schema + ".page_count").get().page_count;
    assert.equal(db.prepare("PRAGMA " + schema + ".max_page_count=" + pages).get().max_page_count, pages);
}
test("SQLITE_FULL during reverse preserves framed versions, NULLs and newly appended records", t => {
    const work = scratch(t);
    seed(work);
    sql(work.consensus, db => {
        db.prepare("INSERT INTO history(payload) VALUES(?)").run(JSON.stringify("z".repeat(256 * 1024)));
        db.exec("INSERT INTO history DEFAULT VALUES");
    });
    work.migrate("forward");
    storage(work, "frame")(...document("Post migration"));
    const expected = all(work);
    assert.throws(
        () => work.migrate("reverse", { beforeConversion: db => capPages(db) }),
        e => e.errcode === 13,
    );
    assert.deepEqual(all(work), expected);
    sql(work.consensus, db => {
        check(db);
        assert.equal(db.prepare("SELECT count(*) n FROM history WHERE typeof(payload)='text'").get().n, 0);
    });
    work.migrate("reverse");
    assert.deepEqual(all(work), expected);
});
function snapshotPair(work) {
    return [work.information, work.consensus].map(file =>
        sql(file, db => {
            check(db);
            const tables = db
                .prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
                .all();
            return tables.map(({ name }) =>
                db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all(),
            );
        }),
    );
}
test("attached archive SQLITE_FULL rolls back every table in both databases and permits retry", t => {
    const work = scratch(t);
    const args = document("Large prior observation");
    args[2].sample = require("node:crypto")
        .randomBytes(128 * 1024)
        .toString("hex");
    storage(work, "text")(...args);
    work.migrate("forward");
    const expected = snapshotPair(work);
    const save = storage(work, "frame", undefined, db => capPages(db, "consensus"));
    assert.throws(
        () => save(...document("New")),
        error => error.errcode === 13,
    );
    assert.deepEqual(snapshotPair(work), expected);
    storage(work, "frame")(...document("New"));
    assert.equal(all(work)[0].payload, JSON.stringify(args[2]));
});
for (const direction of ["forward", "reverse"]) {
    test(
        "forced termination inside an uncommitted " + direction + " batch recovers every ID",
        { timeout: 20000 },
        async t => {
            const { fork } = require("node:child_process");
            const fs = require("node:fs");
            const path = require("node:path");
            const { once } = require("node:events");
            const work = scratch(t);
            seed(work);
            sql(work.consensus, db => {
                const insert = db.prepare("INSERT INTO history(payload) VALUES(?)");
                for (let i = 0; i < 10; i++) insert.run(JSON.stringify("A".repeat(60000) + i));
            });
            if (direction === "reverse") {
                work.migrate("forward");
                storage(work, "frame")(...document("After"));
            }
            const expected = all(work);
            const script = path.join(work.dir, "stop-during-batch.cjs");
            fs.writeFileSync(
                script,
                `
            const fs=require("node:fs");
            const {join}=require("node:path");
            const work=require(process.argv[2]).workspace();
            for(const file of ["train-information.sqlite","train-consensus.sqlite"])
                fs.copyFileSync(join(__dirname,file),join(work.dir,file));
            let n=0;
            work.migrate(process.argv[3],{
                batch:4,
                beforeConversion(db){db.exec("PRAGMA cache_size=2");},
                afterUpdate(){
                    if(++n===7){
                        process.send(work.dir); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);
                    }
                }
            });
        `,
            );
            const child = fork(
                script,
                [require.resolve("../../test-support/history-pilot/migration-v1"), direction],
                { windowsHide: true },
            );
            t.after(() => {
                if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
            });
            const [dir] = await once(child, "message");
            assert.equal(path.dirname(dir), path.dirname(work.dir));
            assert.match(path.basename(dir), /^rail-history-v1-[a-zA-Z0-9]+$/);
            t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
            const exit = once(child, "exit");
            child.kill("SIGKILL");
            await exit;
            const file = path.join(dir, "train-consensus.sqlite");
            sql(file, db => {
                check(db);
                assert.deepEqual([...records(db)], expected);
                const kind = direction === "forward" ? "blob" : "text";
                assert.equal(
                    db.prepare("SELECT count(*) n FROM history WHERE typeof(payload)=?").get(kind).n,
                    4,
                );
            });
            const fresh = workspace();
            t.after(fresh.close);
            fresh.restartFrom(dir, direction);
            fresh.migrate(direction);
            assert.deepEqual(all(fresh), expected);
        },
    );
}
