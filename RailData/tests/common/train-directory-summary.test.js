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
const {sync}=require("../../src/sync/trains");

function setup(t) {
    const dir=mkdtempSync(join(tmpdir(),"rail-summary-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    return join(dir,"train-information.sqlite");
}

test("sync accepts any valid schedule and returns unresolved numbers in directory order",t=>{
    const file=setup(t);
    db.importDirectory(["01238 - LAST","01234 - FIRST","01236 - MIDDLE"],file);
    const sql=new DatabaseSync(file);
    try {
        const insert=sql.prepare("INSERT INTO provider_schedules VALUES (?,?,?,?)");
        insert.run("NTES","01236","2026-12-18","{}");
        insert.run("NTES","01238","2026-12-18","{}");
        const schedule=JSON.stringify({trainNumber:"01236",trainName:"MIDDLE",runningDays:"DAILY",stops:[
            {code:"AAA",name:"Alpha",day:1,distanceKm:0,departure:"09:00"},
            {code:"BBB",name:"Beta",day:1,distanceKm:10,arrival:"09:30"}
        ]});
        insert.run("eRail","01236","2026-12-16",schedule);
        insert.run("eRail","01234","2026-12-16",schedule);
    } finally { sql.close(); }
    assert.deepEqual(db.syncCandidates(file),["01234","01238"]);
});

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

test("monthly refresh skips valid routes and keeps older details on failure",async t=>{
    const databaseFile=setup(t);
    for (const train_no of ["01234","01235"]) {
        db.save("NTES",{success:true,data:{trainInfo:{train_no,train_name:"TEST MAIL",running_days:"1111111",
            type:"MAIL",from_time:"23:00",travel_time:"01:30 hrs"},route:[{stnCode:"ABC"}]}},databaseFile);
    }
    const connection=new DatabaseSync(databaseFile);
    connection.prepare("INSERT INTO provider_schedules VALUES ('NTES','01234','2020-01-01T00:00:00.000Z',?)").run(
        JSON.stringify({trainNumber:"01234",trainName:"TEST MAIL",runningDays:"DAILY",stops:[
            {code:"ABC",name:"Start",day:1,distanceKm:0,departure:"23:00"},
            {code:"DEF",name:"End",day:2,distanceKm:90,arrival:"00:30"}
        ]}));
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

test("retry visits only unresolved routes and subsequent runs make no schedule calls",async t=>{
    const databaseFile=setup(t);
    const {enrich}=require("../../src/sync/trains");
    const request=require("../../src/api/v1/train-information/request");
    const normalize=require("../../src/common/trains/normalize");
    const {ApiError}=require("../../src/common/error");
    db.importDirectory(["01234 - EXPRESS","01235 - MAIL"],databaseFile);
    const attempts=[];
    t.mock.method(request,"fetchSchedule",async (trainNumber,provider)=>{
        attempts.push(trainNumber);
        if (trainNumber==="01235" && attempts.filter(n=>n===trainNumber).length<=4)
            throw new ApiError("SERVICE_UNAVAILABLE");
        const schedule={trainNumber,trainName:"MAIL",runningDays:"MON",stops:[
            {name:"Start",code:"AAA",day:1,distanceKm:0,departure:"21:00"},
            {name:"Halt",code:"BBB",day:2,distanceKm:100,arrival:"23:51",departure:"00:01"},
            {name:"End",code:"CCC",day:2,distanceKm:150,arrival:"01:00"}
        ]};
        const result=normalize(schedule);
        assert.equal(result.data.route[1].day,"1");
        assert.equal(result.data.route[1].haltMinutes,10);
        assert.equal(result.data.trainInfo.travel_time,"4:00 hrs");
        db.save(provider,result,databaseFile,schedule);
        return result;
    });
    const progress=[];
    assert.deepEqual(await enrich((...args)=>progress.push(args),databaseFile),{done:2,total:2,failed:0});
    assert.deepEqual(progress.at(-1),[2,2,0]);
    assert.equal(attempts.filter(n=>n==="01234").length,1);
    assert.equal(attempts.filter(n=>n==="01235").length,5);
    assert.deepEqual(await enrich(undefined,databaseFile),{done:0,total:0,failed:0});
    assert.equal(attempts.length,6);
});
