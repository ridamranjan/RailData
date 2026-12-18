"use strict";
const temporaryDatabase = require("../../../../test-support/database");
const test=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {parse}=require("../../../../src/common/provider/NTES/live-station");
const response=require("../../../../src/api/v1/live-station/response");

test("one schedule batch covers repeated numbers and excludes cancelled and classified rows",t=>{
    const consensus=require("../../../../src/common/trains/consensus");
    const read=t.mock.method(consensus,"readMany",numbers=>{
        assert.deepEqual([...numbers],["01234","02345"]);
        return new Map([["01234",{data:{
            trainInfo:{from_stn_code:"AAA",to_stn_code:"BBB",classes:["SL"]},
            route:[{stnCode:"ST",arrival:"09:15"}]
        }}]]);
    });
    const row={trainNo:"01234",source:"AAA",destination:"BBB",arrival:{scheduled:"09:15"}};
    const rows=[row,{...row,trainNo:"02345"},{...row,arrival:{scheduled:"10:30"}},
        {...row,trainNo:"03456",arrival:{status:"Cancelled"}},{...row,trainNo:"04567",classes:"CC"}];
    const result=response({stationCode:"ST"},rows,8,0,":memory:");
    assert.equal(read.mock.callCount(),1);
    assert.deepEqual(result.data.trains.map(train=>train.classes),["SL","","","","CC"]);
    assert.deepEqual(result.data.trains.map(train=>train.classesSource),["Consensus",null,null,null,"NTES"]);
    assert.equal(row.classes,undefined);
});

test("NTES cancellations and terminal events retain the board's scheduled time",()=>{
    const html=`<table><tr><th>1 Train departing from/arriving at ST- SURAT in next 8 Hrs.</th></tr>
        <tr><td>1</td><td><b>19006</b><b>BSL ST EXP</b><font>(BSL-ST) MAIL EXPRESS</font></td>
        <td>Cancelled -- 05:00</td><td>Destination</td><td></td></tr></table>`;
    const {data}=parse(html,"ST",null,8);
    const [train]=response(data,data.trains,8,0,":memory:").data.trains;
    assert.equal(train.arrival.actual,"Cancelled");
    assert.equal(train.arrival.scheduled,"05:00");
    assert.equal(train.arrival.delay,"");
    assert.equal(train.arrival.delayed,false);
    assert.equal(train.departure.actual,"DSTN");
    assert.equal(train.cancelled,true);
    assert.equal(train.classes,"");
    assert.equal(train.platform,"");
});

test("only missing classes use a verified schedule and all event data stays on the NTES row",t=>{
    const file = temporaryDatabase(t);
    const db=new DatabaseSync(file);
    db.exec("CREATE TABLE station_directory(code TEXT,name TEXT); INSERT INTO station_directory VALUES ('AAA','Alpha'),('BBB','Beta')");
    db.close();
    const schedules=new DatabaseSync(file+".consensus.sqlite");
    schedules.exec("CREATE TABLE schedules(train_no TEXT PRIMARY KEY,payload TEXT)");
    schedules.prepare("INSERT INTO schedules VALUES (?,?)").run("01234",JSON.stringify({data:{
        trainInfo:{from_stn_code:"AAA",to_stn_code:"BBB",classes:["SL","3A"]},
        route:[{stnCode:"ST",arrival:"09:10",departure:"09:15",platform:8}]
    }}));
    schedules.close();
    const row={trainNo:"01234",source:"AAA",destination:"BBB",platformNumber:"3",
        arrival:{time:"09:15",scheduled:"09:10",delayMinutes:5,status:"5 Mins.",estimated:false},
        departure:{time:"09:16",scheduled:"09:15",delayMinutes:1,status:"1 Min.",estimated:true}};
    const board={stationCode:"ST",stationName:"SURAT",to:null};
    const result=response(board,[row,{...row,classes:"CC"},{...row,destination:"CCC"},
        {...row,arrival:{...row.arrival,scheduled:"09:05"}},{...row,arrival:{status:"Cancelled",scheduled:"09:10"}}],8,0,file);
    const [a,b,c,d,e]=result.data.trains;
    assert.equal(a.sourceName,"Alpha");
    assert.equal(a.destName,"Beta");
    assert.equal(a.classes,"SL,3A");
    assert.equal(a.classesSource,"Consensus");
    assert.equal(a.platform,"3");
    assert.equal(a.arrival.actual,"09:15");
    assert.equal(a.arrival.delay,"5 Mins.");
    assert.equal(a.departure.actual,"09:16");
    assert.equal(a.departure.delay,"1 Min.");
    assert.equal(b.classes,"CC");
    assert.equal(b.classesSource,"NTES");
    assert.equal(c.classes,"");
    assert.equal(d.classes,"");
    assert.equal(d.arrival.scheduled,"09:05");
    assert.equal(e.classes,"");
    assert.equal(row.classes,undefined);
});
