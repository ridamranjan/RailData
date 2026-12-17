"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {mkdtempSync,rmSync}=require("node:fs");
const {join}=require("node:path");
const {tmpdir}=require("node:os");
const db=require("../../../../src/common/trains/database");
const createServer=require("../../../../src/server");
const category=require("../../../../src/api/v1/trains-by-category/request");

function fixture(t) {
    const folder=mkdtempSync(join(tmpdir(),"rail-types-"));
    t.after(()=>rmSync(folder,{recursive:true,force:true}));
    const databaseFile=join(folder,"test.sqlite");
    const save=(train_no,type,provider="NTES")=>db.save(provider,{success:true,data:{
        trainInfo:{train_no,type,train_name:"TEST EXPRESS",from_time:"23:30",
            travel_time:"25:10 hrs",running_days:"1111111"},
        route:[{stnCode:"AAA"},{stnCode:"BBB"}]
    }},databaseFile);
    return {databaseFile,save};
}

test("category matches the newest known type, preserves zeros and needs no schedule payload",t=>{
    const {databaseFile,save}=fixture(t);
    save("01234","SHATABDI","RailYatri");
    save("01234","JAN SHATABDI");
    save("12345","SHATABDI");
    save("23456",null);
    const connection=new DatabaseSync(databaseFile);
    connection.exec("UPDATE train_directory SET schedule_fetched_at='2020-01-01T00:00:00.000Z' WHERE provider='RailYatri'; DELETE FROM train_information");
    connection.close();
    const result=category("Jan Shatabdi",{databaseFile});
    assert.equal(result.data.query,"jan-shatabdi");
    assert.equal(result.data.count,1);
    const [train]=result.data.trains;
    assert.ok(Date.parse(train.scheduleFetchedAt));
    assert.deepEqual(train,{trainNo:"01234",trainName:"TEST EXPRESS",trainType:"JAN SHATABDI",
        daysOfRun:"DAILY",sourceDeparture:"23:30",travelMinutes:1510,scheduleFetchedAt:train.scheduleFetchedAt});
    assert.deepEqual(category("shatabdi",{databaseFile}).data.trains.map(t=>t.trainNo),["12345"]);
    assert.deepEqual(category("heritage",{databaseFile}),{success:true,data:{query:"heritage",count:0,trains:[]}});
});

test("HTTP category searches group aliases, deduplicate before limiting and bill by result count",async t=>{
    const {databaseFile,save}=fixture(t);
    for(let i=10;i>=0;i--) save(String(20000+i),["SUPER FAST","SUF","SUPERFAST"][i%3]);
    save("20000","SUPERFAST","RailYatri");
    save("01234","MAIL_EXPRESS");
    const server=createServer({databaseFile});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>server.close());
    const client=globalThis.fetch;
    const mock=t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected provider request"));
    const get=path=>client("http://127.0.0.1:"+server.address().port+"/api/v1/trains-by-category/"+path);
    for (const [query,count,units] of [["SUPERFAST",10,1],["superfast?count=100",11,2],["Mail%20Express",1,1],["premium",0,0]]) {
        const res=await get(query);
        assert.equal(res.status,200);
        assert.equal(res.headers.get("X-API-Usage"),String(units));
        const {data}=await res.json();
        assert.equal(data.count,count);
        const ids=data.trains.map(train=>train.trainNo);
        assert.equal(ids.length,count);
        assert.deepEqual(ids,[...new Set(ids)].sort());
    }
    for (const path of ["unknown","%ZZ","%20","superfast?count=0","special?count=101","special?count=1&count=2"])
        assert.equal((await get(path)).status,400,path);
    assert.equal((await get("request/NTES/superfast")).status,404);
    assert.equal(mock.mock.callCount(),0);
});
