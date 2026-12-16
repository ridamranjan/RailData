"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const createServer = require("../../../../src/server");
const db = require("../../../../src/common/trains/database");
const { providers } = require("../../../../src/api/v1/train-by-number/request");

test("train by number returns only the four lookup fields and preserves full schedules", async t => {
    const folder = mkdtempSync(join(tmpdir(),"rail-lookup-"));
    const databaseFile = join(folder,"test.sqlite");
    const server = createServer({databaseFile});
    t.after(()=>{
        server.close();
        rmSync(folder,{recursive:true,force:true});
    });
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const origin = "http://127.0.0.1:" + server.address().port;
    const client = globalThis.fetch;
    const outbound = t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected provider call"));
    const get = path => client(origin + "/api/v1/train-by-number/" + path);
    const record = {success:true,data:{
        trainInfo:{train_no:"22824",train_name:"BBS TEJAS RAJ",running_days:"0111010",type:"RAJDHANI",classes:[]},
        route:[{stnCode:"AAA"},{stnCode:"BBB"}]
    }};
    for (const provider of providers) db.save(provider,record,databaseFile);
    const expected = {success:true,data:{query:"22824",count:1,trains:[
        {trainNo:"22824",trainName:"BBS TEJAS RAJ",daysOfRun:"TUE, WED, THU, SAT",trainType:"RAJDHANI"}
    ]}};
    for (const path of ["22824","database/ntes/22824",
        ...providers.map(provider=>"request/"+provider+"/22824")]) {
        const response = await get(path);
        assert.equal(response.status,200);
        assert.deepEqual(await response.json(),expected);
    }
    const rows = await (await client(origin + "/logs/data")).json();
    assert.ok(rows.every(row=>row.requestCount===1 && !row.providers));
    assert.deepEqual(await (await get("request/Seqential/22824")).json(),expected);
    assert.deepEqual(await (await get("request/Fallback/22824")).json(),expected);
    assert.equal((await get("database/Seqential/22824")).status,400);
    assert.equal((await get("request/Consensus/22824")).status,400);
    assert.equal((await get("database/consensus/22824")).status,400);
    assert.deepEqual(db.read("NTES","22824",databaseFile).response,record);
    record.data.trainInfo = {train_no:"01234",train_name:"TEST"};
    db.save("NTES",record,databaseFile);
    const result = await (await get("request/NTES/01234")).json();
    assert.deepEqual(result.data.trains,[{trainNo:"01234",trainName:"TEST",daysOfRun:null,trainType:null}]);
    assert.equal((await get("00000")).status,400);
    assert.equal((await get("request/unknown/22824")).status,400);
    assert.equal((await get("database/NTES/99999")).status,404);
    assert.equal(outbound.mock.callCount(),0);
});
