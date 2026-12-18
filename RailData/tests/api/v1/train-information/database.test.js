"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const createServer = require("../../../../src/server");
const db = require("../../../../src/common/trains/database");

async function setup(t) {
    const dir = mkdtempSync(join(tmpdir(), "raildata-test-"));
    const databaseFile = join(dir, "test.sqlite");
    const server = createServer({ databaseFile });
    const client = globalThis.fetch;
    const outbound = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected provider request"));
    t.after(() => {
        server.close();
        rmSync(dir, { recursive: true, force: true });
        assert.equal(outbound.mock.callCount(), 0);
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const url = "http://127.0.0.1:" + server.address().port + "/api/v1/train-information/";
    return {
        databaseFile,
        compare: number => client(new URL("/playground/comparison/" + number, url)),
        lookup: (path, options) => client(url + "database/" + path, options),
        combined: (number, options) => client(url + "database/Consensus/" + number, options)
    };
}

function schedule(info, route) {
    return { success: true, data: {
        trainInfo: { train_no: "01234", classes: [], total_distance: 100, ...info },
        route: route ?? [{ stnCode: "AAA" }, { stnCode: "BBB", distance: "100" }]
    } };
}

test("local reads exclude expired, invalid and future timestamps without refreshing", async t => {
    const { databaseFile, lookup, compare } = await setup(t);
    db.save("NTES", schedule({}), databaseFile);
    const sql = new (require("node:sqlite").DatabaseSync)(databaseFile);
    const now = Date.now();
    t.mock.method(Date, "now", () => now);
    const cutoff = now - 24 * 60 * 60 * 1000;
    try {
        const update = sql.prepare("UPDATE train_information SET fetched_at = ?");
        update.run(new Date(cutoff + 1).toISOString());
        assert.equal((await lookup("NTES/01234")).status,200);
        assert.equal(db.readAll("01234",databaseFile).length,1);
        for (const time of [new Date(cutoff).toISOString(), "invalid", new Date(now + 1).toISOString()]) {
            update.run(time);
            assert.deepEqual(db.readAll("01234",databaseFile),[]);
            assert.equal((await lookup("NTES/01234")).status,404);
            assert.equal((await compare("01234")).status,404);
        }
    } finally { sql.close(); }
});

test("combined lookup merges five stored sources, reports conflicts and leaves records intact", async t => {
    const { databaseFile, combined, compare } = await setup(t);
    const records = {
        eRail: schedule({}, [{ stnCode: "AAA", platform: 7 }, { stnCode: "BBB" }]),
        ConfirmTKT: schedule({ pantry_type: "NONE" }),
        RailYatri: schedule({ classes: ["SL", "3A"] }, [
            { stnCode: "AAA", coordinates: { latitude: 22, longitude: 88 } }, { stnCode: "BBB" }
        ]),
        NTES: schedule({ total_distance: 98, type: "SUPERFAST", classes: ["SL"] }),
        IndianRailways: schedule({ type: null }, [
            { stnCode: "AAA", platform: null, coordinates: { latitude: null, longitude: 87 } },
            { stnCode: "BBB", distance: "100" }
        ])
    };
    for (const [key, record] of Object.entries(records)) db.save(key, record, databaseFile);
    const before = db.readAll("01234", databaseFile);
    const response = await combined("01234");
    assert.equal(response.status, 200);
    const body = await response.json();
    const { success, data } = body;
    assert.deepEqual(Object.keys(body), ["success", "data"]);
    assert.deepEqual(await (await combined("01234?comparison=1")).json(), body);
    const details = await (await compare("01234")).json();
    const { comparison } = details;
    assert.equal(success, true);
    assert.equal(comparison.sources.length, 5);
    assert.equal(comparison.baseProvider, "IndianRailways");
    assert.equal(comparison.conflicts.total_distance.NTES, 98);
    assert.equal(data.trainInfo.total_distance, 100);
    assert.equal(data.trainInfo.type, "SUPERFAST");
    assert.equal(data.trainInfo.pantry_type, "NONE");
    assert.deepEqual(data.trainInfo.classes, ["SL", "3A"]);
    assert.equal(data.route[0].platform, 7);
    assert.deepEqual(data.route[0].coordinates, { latitude: 22, longitude: 87 });
    assert.deepEqual(details.data, data);
    assert.equal(Object.keys(details.comparison.records).length, 5);
    const { trainInfo, route } = details.comparison.selected;
    assert.equal(trainInfo.total_distance, "IndianRailways");
    assert.equal(trainInfo.type, "NTES");
    assert.deepEqual(trainInfo.classes, { SL: "NTES", "3A": "RailYatri" });
    assert.equal(route[0].platform, "eRail");
    assert.equal(route[0].latitude, "RailYatri");
    assert.equal(route[0].longitude, "IndianRailways");
    assert.deepEqual(db.readAll("01234", databaseFile), before);
});

test("combined lookup uses the most common route and distance, matching repeated stops by visit", async t => {
    const { databaseFile, compare } = await setup(t);
    const stops = ["AAA", "CCC", "AAA", "BBB"].map(stnCode => ({ stnCode }));
    db.save("IndianRailways", schedule({}, [
        { stnCode: "AAA", platform: 1 }, { stnCode: "AAA", platform: 2 }, { stnCode: "BBB" }
    ]), databaseFile);
    db.save("NTES", schedule({ total_distance: 99 }, stops), databaseFile);
    db.save("RailYatri", schedule({}, stops), databaseFile);
    db.save("eRail", schedule({}, stops), databaseFile);
    const { data, comparison } = await (await compare("01234")).json();
    assert.equal(comparison.baseProvider, "RailYatri");
    assert.deepEqual(data.route.map(s => s.platform), [1, undefined, 2, undefined]);
});

test("combined lookup handles missing data, invalid requests and single-provider coverage", async t => {
    const { databaseFile, combined } = await setup(t);
    assert.equal((await combined("01234")).status, 404);
    assert.equal(existsSync(databaseFile), false);
    for (const value of ["00000", "1234", "abcde"]) {
        assert.equal((await combined(value)).status, 400);
    }
    assert.equal((await combined("01234", { method: "POST" })).status, 405);
    const record = schedule({ train_name: "TEST" });
    db.save("NTES", record, databaseFile);
    assert.equal((await combined("99999")).status, 404);
    const result = await (await combined("01234")).json();
    assert.deepEqual(result.data, record.data);
    assert.equal(result.comparison, undefined);
});

test("extra fields and comparison metadata stay in SQLite and out of public responses", async t => {
    const { databaseFile, combined, lookup } = await setup(t);
    const record = schedule({ extra: 1 }, [
        { stnCode:"AAA", extra:2, coordinates:{latitude:0, longitude:0, extra:3} },
        { stnCode:"BBB" }
    ]);
    db.save("NTES",record,databaseFile,{ extra:4 });
    for (const response of [await combined("01234"), await lookup("NTES/01234")]) {
        const result = await response.json();
        assert.deepEqual(Object.keys(result.data),["trainInfo","route"]);
        assert.equal(result.data.route.length,2);
        assert.equal(JSON.stringify(result).includes("extra"),false);
    }
    assert.deepEqual(db.read("NTES","01234",databaseFile).response,record);
    const sqlite = new (require("node:sqlite").DatabaseSync)(databaseFile,{readOnly:true});
    try {
        assert.equal(JSON.parse(sqlite.prepare("SELECT metadata FROM train_comparisons").get().metadata).baseProvider,"NTES");
        assert.equal(JSON.parse(sqlite.prepare("SELECT schedule FROM provider_schedules").get().schedule).extra,4);
    } finally {
        sqlite.close();
    }
});

test("database route returns only the requested provider's saved payload without refreshing", async t => {
    const { databaseFile, lookup } = await setup(t);
    const payload = distance => ({
        success: true,
        data: { trainInfo: { train_no: "01234", total_distance: distance }, route: [{ stnCode: "AAA" }] }
    });
    db.save("NTES", payload(100), databaseFile);
    db.save("eRail", payload(110), databaseFile);
    const before = db.read("NTES", "01234", databaseFile);
    const result = await lookup("ntes/01234");
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), payload(100));
    assert.deepEqual(await (await lookup("eRail/01234")).json(), payload(110));
    assert.deepEqual(db.read("NTES", "01234", databaseFile), before);
    for (const path of ["IndianRailways/01234", "NTES/12345"]) {
        const missing = await lookup(path);
        assert.equal(missing.status, 404);
        assert.equal((await missing.json()).error.code, "TRAIN_NOT_FOUND");
    }
});

test("database route validates inputs and never creates a missing database", async t => {
    const { databaseFile, lookup } = await setup(t);
    assert.equal((await lookup("NTES/12345")).status, 404);
    for (const path of ["unknown/12345", "NTES/00000", "NTES/1234", "NTES/abcde"]) {
        assert.equal((await lookup(path)).status, 400);
    }
    const post = await lookup("NTES/12345", { method: "POST" });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get("allow"), "GET");
    assert.equal(existsSync(databaseFile), false);
});
