"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const createServer = require("../../../../src/server");
const { DatabaseSync } = require("node:sqlite");

test("autocomplete ranks directory matches, checks usage and never calls providers", async t=>{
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
    const get = path=>client(origin+"/api/v1/station-autocomplete/"+path);
    const search = async path=>(await (await get(path)).json()).data;
    assert.deepEqual(await search("bbs"),{query:"bbs",count:0,stations:[]});
    const db = new DatabaseSync(databaseFile);
    db.exec("CREATE TABLE station_directory(code TEXT PRIMARY KEY, name TEXT)");
    const insert = db.prepare("INSERT INTO station_directory VALUES (?,?)");
    insert.run("NDLS","NEW DELHI");
    insert.run("DLI","DELHI");
    insert.run("DLIA","NORTH DELHI");
    for (let i=0;i<12;i++) insert.run("T"+i,"TEST "+i);
    db.close();
    const history = async () => (await client(origin+"/logs/data")).json();
    const before = await history();
    for (const query of ["d","de","delhi","delhi?count=1"]) {
        const preview = await client(origin+"/playground/suggestions/station-autocomplete/"+query);
        assert.equal(preview.headers.get("X-API-Usage"),"0");
        assert.ok((await preview.json()).data.count > 0);
    }
    assert.deepEqual(await history(),before);
    const submitted = await get("delhi");
    assert.equal(submitted.headers.get("X-API-Usage"),"1");
    const after = await history();
    assert.equal(after.length,before.length+1);
    assert.equal(after[0].requestCount,1);
    assert.deepEqual((await search("new%20delhi")).stations,[{stationCode:"NDLS",stationName:"NEW DELHI",state:null,district:null,railway:null}]);
    assert.deepEqual((await search("dLi")).stations.map(s=>s.stationCode),["DLI","DLIA"]);
    assert.deepEqual((await search("delhi?count=2")).stations.map(s=>s.stationCode),["DLI","NDLS"]);
    assert.equal((await search("test")).count,10);
    const many = await get("test?count=12");
    assert.equal(many.headers.get("X-API-Usage"),"2");
    assert.equal((await many.json()).data.count,12);
    assert.equal((await get("missing")).headers.get("X-API-Usage"),"0");
    assert.equal((await search("%25")).count,0);
    for(const path of ["%20","%ZZ","%00","x".repeat(161),"a?count=0","a?count=101","a?count=1&count=2"]) {
        assert.equal((await get(path)).status,400,path);
    }
    assert.equal((await get("request/NTES/20861")).status,404);
    assert.equal(mock.mock.callCount(),0);
    const logs = await (await client(origin+"/logs/data")).json();
    assert.ok(logs.every(row=>row.path==="/api/v1/station-autocomplete/:query"));
});
