"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const startTestServer = require("../../../../test-support/server");
const { DatabaseSync } = require("node:sqlite");

test("station by code returns only exact matches and charges only successful lookups", async t=>{
    const { databaseFile, origin, client } = await startTestServer(t, { temporaryDatabase: true });
    const mock = t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected external request"));
    const get = path=>client(origin+"/api/v1/station-by-code/"+path);
    const db = new DatabaseSync(databaseFile);
    db.exec("CREATE TABLE station_directory(code TEXT PRIMARY KEY, name TEXT)");
    db.exec("INSERT INTO station_directory VALUES ('NDLS','NEW DELHI'),('NDA','OTHER')");
    db.close();

    const response = await get("ndLs");
    assert.equal(response.status,200);
    assert.equal(response.headers.get("X-API-Usage"),"1");
    assert.deepEqual(await response.json(),{success:true,data:{
        query:"NDLS",count:1,stations:[{stationCode:"NDLS",stationName:"NEW DELHI",state:null,district:null,railway:null,railwayName:null,division:null,divisionName:null,city:null,stationType:null,category:null,engineeringSection:null,lat:null,lon:null}]
    }});
    for (const code of ["ND","DELHI","123","N%20D","ABCDEF"]) {
        const invalid = ["123","N%20D","ABCDEF"].includes(code);
        const result = await get(code);
        assert.equal(result.status,invalid ? 400 : 404);
        assert.equal(result.headers.get("X-API-Usage"),"0");
        assert.equal((await result.json()).error.code,invalid ? "INVALID_STATION_CODE" : "STATION_NOT_FOUND");
    }
    assert.equal((await get("request/NTES/NDLS")).status,404);
    const logs = await (await client(origin+"/logs/data")).json();
    assert.equal(logs.reduce((sum,row)=>sum+row.requestCount,0),1);
    assert.ok(logs.some(row=>row.path === "/api/v1/station-by-code/NDLS"));
    assert.equal(mock.mock.callCount(),0);
});
