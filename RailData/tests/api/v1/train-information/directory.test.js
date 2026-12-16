"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const db = require("../../../../src/api/v1/train-information/database");
const createServer = require("../../../../src/server");

test("directory survives schedule expiry, handles aliases, and keeps distinct numbers sharing a name", async t => {
    const folder = mkdtempSync(join(tmpdir(),"train-directory-"));
    const databaseFile = join(folder,"trains.sqlite");
    const server = createServer({databaseFile});
    t.after(()=>{
        server.close();
        rmSync(folder,{recursive:true,force:true});
    });
    const record = name => ({success:true,data:{
        trainInfo:{train_no:"01234",train_name:name},route:[{stnCode:"A"},{stnCode:"B"}]
    }});
    db.save("NTES",record("ALIAS"),databaseFile);
    const sql = new DatabaseSync(databaseFile);
    sql.exec("DROP TABLE train_directory; UPDATE train_information SET fetched_at='2001-01-01T00:00:00.000Z'");
    sql.close();
    assert.equal(db.read("NTES","01234",databaseFile),null);
    const list = ["01234 - TEST EXPRESS","54321 - TEST EXPRESS"];
    assert.equal(db.importDirectory(list,databaseFile),2);
    assert.equal(db.importDirectory(list,databaseFile),2);
    assert.throws(()=>db.importDirectory(["01234 - BAD","invalid"],databaseFile));
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const get = query=>fetch("http://127.0.0.1:"+server.address().port+"/api/v1/train-directory?"+query);
    assert.equal((await get("number=01234")).status,404);
    assert.equal((await get("name=ALIAS")).status,404);
    const read = query => db.searchDirectory(new URLSearchParams(query),databaseFile).data;
    assert.deepEqual((read("name=test++express")).trains,[
        {trainNo:"01234",trainName:"TEST EXPRESS"},{trainNo:"54321",trainName:"TEST EXPRESS"}
    ]);
    assert.equal((read("number=01234")).trains[0].trainName,"TEST EXPRESS");
    assert.equal((read("number=01234&provider=ntes")).trains[0].trainName,"ALIAS");
    db.save("NTES",record("UPDATED"),databaseFile);
    assert.equal((read("name=alias")).count,0);
    assert.equal((read("name=updated")).trains[0].trainNo,"01234");
    for (const invalid of ["number=123","number=00000","name=hi&number=01234","name=hi&provider=unknown","name="]) {
        assert.throws(()=>read(invalid),{status:400});
    }
});
