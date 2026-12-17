"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {mkdtempSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const db=require("../../src/common/trains/database");
const number=require("../../src/api/v1/train-by-number/request");
const name=require("../../src/api/v1/trains-by-name/request");
const {sync}=require("../../src/sync-trains");

function setup(t) {
    const dir=mkdtempSync(join(tmpdir(),"rail-summary-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return join(dir,"train-information.sqlite");
}

test("upgrade retains expired summaries independently of full schedules and alias imports",async t=>{
    const databaseFile=setup(t);
    const options={databaseFile};
    const old=new DatabaseSync(databaseFile);
    old.exec(`CREATE TABLE train_directory(provider TEXT,train_no TEXT,train_name TEXT,updated_at TEXT,
        PRIMARY KEY(provider,train_no));
        INSERT INTO train_directory VALUES('IndianRailways','01234','ABC MAIL','2020-01-01');
        CREATE TABLE train_information(provider TEXT,train_no TEXT,fetched_at TEXT,payload TEXT,
        PRIMARY KEY(provider,train_no))`);
    const fetched="2020-01-01T00:00:00.000Z";
    old.prepare("INSERT INTO train_information VALUES ('NTES','01234',?,?)").run(fetched,
        JSON.stringify({success:true,data:{trainInfo:{train_no:"01234",train_name:"ABC EXPRESS",
            running_days:"1000000",type:"MAIL",from_time:"00:00",travel_time:"26:05 hrs"},route:[{stnCode:"ABC"}]}}));
    old.close();
    const mock=t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected request"));
    assert.equal((await number("01234",options)).data.trains[0].daysOfRun,"MON");
    const upgraded=new DatabaseSync(databaseFile);
    upgraded.exec("DELETE FROM train_information");
    upgraded.close();
    db.importDirectory(["01234 - ABC MAIL"],databaseFile);
    const expected={trainNo:"01234",trainName:"ABC MAIL",daysOfRun:"MON",trainType:"MAIL"};
    assert.deepEqual((await number("01234",options)).data.trains,[expected]);
    assert.deepEqual((await name("mail",options)).data.trains,[{...expected,sourceDeparture:"00:00",
        travelMinutes:1565,scheduleFetchedAt:fetched}]);
    await assert.rejects(number("99999",options),{code:"TRAIN_NOT_FOUND"});
    assert.equal(mock.mock.callCount(),0);
});

test("monthly refresh skips complete recent summaries and keeps older details on failure",async t=>{
    const databaseFile=setup(t);
    for (const train_no of ["01234","01235"]) {
        db.save("NTES",{success:true,data:{trainInfo:{train_no,train_name:"TEST MAIL",running_days:"1111111",
            type:"MAIL",from_time:"23:00",travel_time:"01:30 hrs"},route:[{stnCode:"ABC"}]}},databaseFile);
    }
    const connection=new DatabaseSync(databaseFile);
    connection.exec("UPDATE train_directory SET schedule_fetched_at='2020-01-01T00:00:00.000Z' WHERE train_no='01235'; DELETE FROM train_information");
    connection.close();
    const calls=t.mock.method(globalThis,"fetch",async url=>String(url).includes("FetchTrainData")
        ? Response.json(["01234 - TEST MAIL","01235 - TEST MAIL"]) : new Response("",{status:503}));
    assert.deepEqual(await sync(()=>{},databaseFile),{done:0,total:1,failed:1});
    const before=calls.mock.callCount();
    assert.equal((await name("test",{databaseFile})).data.count,2);
    assert.equal((await number("01235",{databaseFile})).data.trains[0].trainType,"MAIL");
    assert.equal(calls.mock.callCount(),before);
});
