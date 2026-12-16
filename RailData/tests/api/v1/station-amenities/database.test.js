"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { mkdtempSync, readFileSync, rmSync, existsSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const reader = require("../../../../src/api/v1/station-amenities/database");
const createServer = require("../../../../src/server");

test("station snapshots work through the stored route without modifying the source",async t=>{
    const dir = mkdtempSync(join(tmpdir(),"station-reader-"));
    const databaseFile = join(dir,"renamed.sqlite");
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    assert.throws(()=>reader.read("ASN",databaseFile),{code:"SERVICE_UNAVAILABLE"});
    assert.equal(existsSync(databaseFile),false);
    const db = new DatabaseSync(databaseFile);
    db.exec("CREATE TABLE station_amenities(station_code TEXT PRIMARY KEY,data TEXT NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)");
    const insert = db.prepare("INSERT INTO station_amenities(station_code,data) VALUES(?,?)");
    insert.run("ASN",JSON.stringify({wheelchairAvailable:"A",atmCount:0,parkingAvailable:false,extra:1}));
    insert.run("BAD","{");
    db.close();
    const before = readFileSync(databaseFile);
    const result = reader.read("asn",databaseFile);
    assert.equal(result.data.wheelchairAvailable,null);
    assert.equal(result.data.atmCount,0);
    assert.equal(result.data.parkingAvailable,false);
    assert.equal(Object.keys(result.data).length,25);
    assert.ok(!Object.hasOwn(result.data,"extra"));
    assert.throws(()=>reader.read("A'--",databaseFile),{code:"INVALID_STATION_CODE"});
    assert.throws(()=>reader.read("BAD",databaseFile),{code:"SERVICE_UNAVAILABLE"});
    const server = createServer({databaseFile});
    t.after(()=>server.close());
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const client = globalThis.fetch;
    const outbound = t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected provider request"));
    const get = path=>client("http://127.0.0.1:"+server.address().port+"/api/v1/station-amenities/"+path);
    assert.deepEqual(await (await get("database/RailDrishti/ASN")).json(),result);
    assert.equal((await get("database/RailDrishti/XYZ")).status,404);
    assert.equal((await get("XYZ")).status,404);
    assert.equal(outbound.mock.callCount(),0);
    assert.deepEqual(readFileSync(databaseFile),before);
});

test("station routes prefer the snapshot and only fall back for missing codes",async t=>{
    const dir = mkdtempSync(join(tmpdir(),"station-priority-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const file = join(dir,"station-amenities.db");
    const databaseFile = join(dir,"station-amenities.sqlite");
    const source = new DatabaseSync(file);
    source.exec("CREATE TABLE station_amenities(station_code TEXT PRIMARY KEY,data TEXT NOT NULL)");
    const insert = source.prepare("INSERT INTO station_amenities VALUES(?,?)");
    insert.run("ASN",JSON.stringify({liftCount:0,parkingAvailable:false}));
    insert.run("BAD","{");
    source.close();
    const before = readFileSync(file);
    const cache = new DatabaseSync(databaseFile);
    cache.exec("CREATE TABLE raildrishti_amenities(code TEXT PRIMARY KEY,fetched INTEGER,payload TEXT)");
    for (const code of ["ASN","BBS","BAD"]) {
        cache.prepare("INSERT INTO raildrishti_amenities VALUES(?,?,?)").run(code,Date.now(),JSON.stringify({liftCount:8}));
    }
    cache.close();
    const server = createServer({databaseFile});
    t.after(()=>server.close());
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const client = globalThis.fetch;
    const outbound = t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected provider request"));
    const get = path=>client("http://127.0.0.1:"+server.address().port+"/api/v1/station-amenities/"+path);
    for (const prefix of ["","request/RailDrishti/","database/RailDrishti/"]) {
        const first = await (await get(prefix+"asn")).json();
        assert.equal(first.data.liftCount,0);
        assert.equal(first.data.parkingAvailable,false);
        assert.equal((await (await get(prefix+"bbs")).json()).data.liftCount,8);
    }
    assert.equal((await get("database/RailDrishti/XYZ")).status,404);
    assert.equal((await get("database/RailDrishti/BAD")).status,503);
    assert.equal(outbound.mock.callCount(),0);
    assert.deepEqual(readFileSync(file),before);
});
