"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {join}=require("node:path");
const {tmpdir}=require("node:os");
const {mkdtempSync,rmSync}=require("node:fs");
const {byCode,search}=require("../../../../src/common/stations/database");
const amenities=require("../../../../src/api/v1/station-amenities/request");

test("station profiles merge by code, reject malformed fields and respect coordinate review",async t=>{
    const dir=mkdtempSync(join(tmpdir(),"rail-profiles-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const databaseFile=join(dir,"station-amenities.sqlite");
    const db=new DatabaseSync(databaseFile);
    db.exec(`CREATE TABLE station_directory(code TEXT PRIMARY KEY,name TEXT);
        INSERT INTO station_directory VALUES ('ASN','ASANSOL JN'),('BAD','TEST');
        CREATE TABLE station_locations(code TEXT,latitude REAL,longitude REAL);
        INSERT INTO station_locations VALUES ('ASN',23.69,86.97);
        CREATE TABLE station_location_review(code TEXT);
        INSERT INTO station_location_review VALUES ('ASN')`);
    db.close();
    assert.equal(byCode("ASN",databaseFile)[0].railway,null);
    const profiles=new DatabaseSync(join(dir,"station-by-code.db"));
    profiles.exec("CREATE TABLE station_by_code(station_code TEXT PRIMARY KEY,data TEXT)");
    const insert=profiles.prepare("INSERT INTO station_by_code VALUES (?,?)");
    insert.run("ASN",JSON.stringify({code:"ASN",name:"Asansol",district:"D>S",division:"ASN",state:"WEST BENGAL",
        railway:"ER",category:"NSG2",stationType:"NSG6",city:42,lat:23.69,lon:86.97}));
    insert.run("AB",JSON.stringify({code:"AB",name:"Asansol East",category:"NSG9",district:"N/A",lat:0,lon:0}));
    insert.run("BAD","invalid JSON");
    insert.run("XY",JSON.stringify({code:"ZZ",name:"Wrong"}));
    profiles.close();
    const row=byCode("ASN",databaseFile)[0];
    assert.equal(row.stationName,"ASANSOL JN");
    assert.equal(row.division,"ASN");
    for (const field of ["district","stationType","city","lat","lon"]) assert.equal(row[field],null);
    assert.equal(byCode("AB",databaseFile)[0].category,null);
    assert.deepEqual(byCode("XY",databaseFile),[]);
    assert.equal(byCode("BAD",databaseFile)[0].railway,null);
    assert.deepEqual(search("ASN",1,databaseFile)[0],{stationCode:"ASN",stationName:"ASANSOL JN",state:"WEST BENGAL",district:null,railway:"ER"});
    assert.deepEqual(search("ASANSOL",10,databaseFile,false).map(x=>x.stationCode),["AB","ASN"]);
    const snapshot=new DatabaseSync(join(dir,"station-amenities.db"));
    snapshot.exec("CREATE TABLE station_amenities(station_code TEXT,data TEXT); INSERT INTO station_amenities VALUES ('ASN','{\"atmCount\":0}')");
    snapshot.close();
    assert.equal((await amenities("ASN",{databaseFile,storedOnly:true})).data.stationCategory,"NSG2");
});
