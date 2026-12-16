"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const createServer = require("../../../../src/server");
const db = require("../../../../src/common/trains/database");

test("autocomplete ranks directory matches, preserves zeros and never calls providers", async t=>{
    const folder = mkdtempSync(join(tmpdir(),"rail-autocomplete-"));
    const databaseFile = join(folder,"test.sqlite");
    const server = createServer({databaseFile});
    t.after(()=>{
        server.close();
        rmSync(folder,{recursive:true,force:true});
    });
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const origin = "http://127.0.0.1:"+server.address().port;
    const client = globalThis.fetch;
    const mock = t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected external request"));
    const get = path=>client(origin+"/api/v1/train-autocomplete/"+path);
    const search = async path=>(await (await get(path)).json()).data;
    assert.deepEqual(await search("bbs"),{query:"bbs",count:0,trains:[]});
    db.importDirectory(["00123 - ADI PURI EXP","20861 - PURI ADI SF","12345 - PURI",
        ...Array.from({length:12},(_,i)=>(30000+i)+" - TEST EXP")],databaseFile);
    db.save("NTES",{success:true,data:{trainInfo:{train_no:"20861",train_name:"PURI EXPRESS"},
        route:[{stnCode:"PURI"},{stnCode:"ADI"}]}},databaseFile);
    const history = async () => (await client(origin+"/logs/data")).json();
    const before = await history();
    for (const query of ["p","pu","puri","puri?count=1"]) {
        const preview = await client(origin+"/playground/suggestions/train-autocomplete/"+query);
        assert.equal(preview.headers.get("X-API-Usage"),"0");
        assert.ok((await preview.json()).data.count > 0);
    }
    assert.deepEqual(await history(),before);
    const submitted = await get("puri");
    assert.equal(submitted.headers.get("X-API-Usage"),"1");
    const after = await history();
    assert.equal(after.length,before.length+1);
    assert.equal(after[0].requestCount,1);
    assert.deepEqual((await search("001")).trains,[{trainNo:"00123",trainName:"ADI PURI EXP"}]);
    assert.deepEqual((await search("pUri")).trains.map(t=>t.trainNo),["12345","20861","00123"]);
    assert.equal((await search("puri%20express")).trains[0].trainName,"PURI EXPRESS");
    assert.equal((await search("30")).count,10);
    assert.equal((await search("test?count=12")).count,12);
    assert.equal((await search("puri?count=1")).count,1);
    assert.equal((await search("%25")).count,0);
    for(const path of ["%20","%ZZ","%00","x".repeat(161),"a?count=0","a?count=101","a?count=1&count=2"]) {
        assert.equal((await get(path)).status,400,path);
    }
    assert.equal((await get("request/NTES/20861")).status,404);
    assert.equal(mock.mock.callCount(),0);
    const logs = await (await client(origin+"/logs/data")).json();
    assert.ok(logs.every(row=>row.path==="/api/v1/train-autocomplete/:query"));
});
