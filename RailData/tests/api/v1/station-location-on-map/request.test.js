"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {join}=require("node:path");
const {tmpdir}=require("node:os");
const {mkdtempSync,rmSync}=require("node:fs");
const createServer=require("../../../../src/server");
const location=require("../../../../src/api/v1/station-location-on-map/request");

function setup(t) {
    const dir=mkdtempSync(join(tmpdir(),"rail-location-"));
    const databaseFile=join(dir,"stations.sqlite");
    const db=new DatabaseSync(databaseFile);
    db.exec(`CREATE TABLE station_directory(code TEXT PRIMARY KEY,name TEXT);
        INSERT INTO station_directory VALUES ('ASN','ASANSOL JN'),('ST','SURAT')`);
    db.close();
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return {databaseFile,trainDatabaseFile:join(dir,"trains.sqlite")};
}

function add(file,day,latitude,longitude) {
    const db=new DatabaseSync(file);
    try {
        db.exec("CREATE TABLE IF NOT EXISTS train_information(fetched_at TEXT,payload TEXT)");
        const payload={success:true,data:{route:[{stnCode:"ASN",coordinates:{latitude,longitude}}]}};
        db.prepare("INSERT INTO train_information VALUES (?,?)").run("2024-01-0"+day+"T00:00:00.000Z",JSON.stringify(payload));
    } finally { db.close(); }
}

test("station coordinates persist independently and only valid, newer pairs replace them",t=>{
    const options=setup(t);
    const read=()=>location("asn",options).data.coordinates;
    assert.throws(read,{code:"STATION_LOCATION_UNAVAILABLE"});
    add(options.trainDatabaseFile,1,91,85);
    add(options.trainDatabaseFile,2,0,0);
    add(options.trainDatabaseFile,3,null,86);
    assert.throws(read,{code:"STATION_LOCATION_UNAVAILABLE"});
    add(options.trainDatabaseFile,4,23.69,86.97);
    assert.deepEqual(read(),{latitude:23.69,longitude:86.97});
    add(options.trainDatabaseFile,5,23,181);
    assert.deepEqual(read(),{latitude:23.69,longitude:86.97});
    add(options.trainDatabaseFile,6,23.691101,86.974812);
    assert.deepEqual(read(),{latitude:23.691101,longitude:86.974812});
    rmSync(options.trainDatabaseFile);
    assert.deepEqual(read(),{latitude:23.691101,longitude:86.974812});
});

test("station map lookup validates exact codes and serves local coordinates without outbound calls",async t=>{
    const {databaseFile}=setup(t);
    add(databaseFile,1,23.691101,86.974812);
    const server=createServer({databaseFile});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>server.close());
    const client=globalThis.fetch;
    const outbound=t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected network request"));
    const get=code=>client("http://127.0.0.1:"+server.address().port+"/api/v1/station-location-on-map/"+code);
    const res=await get("aSn");
    assert.equal(res.status,200);
    assert.equal(res.headers.get("X-API-Usage"),"1");
    assert.deepEqual(await res.json(),{success:true,data:{
        stationCode:"ASN",stationName:"ASANSOL JN",coordinates:{latitude:23.691101,longitude:86.974812},
        mapUrl:"https://www.openstreetmap.org/?mlat=23.691101&mlon=86.974812#map=16/23.691101/86.974812"
    }});
    const db=new DatabaseSync(databaseFile);
    db.exec("INSERT INTO station_location_review VALUES ('ASN')");
    db.close();
    for (const code of ["ST","ASN"]) {
        const response=await get(code);
        assert.equal(response.status,404);
        const body=await response.json();
        assert.equal(body.success,false);
        assert.equal(body.error.code,"STATION_LOCATION_UNAVAILABLE");
    }
    assert.equal((await get("123")).status,400);
    assert.equal((await get("UNKNOWN")).status,400);
    assert.equal((await get("XYZ")).status,404);
    assert.equal((await get("request/NTES/ASN")).status,404);
    assert.equal(outbound.mock.callCount(),0);
});
