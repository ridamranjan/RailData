"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {DatabaseSync} = require("node:sqlite");
const {directory,ntesDirectory,createView} = require("../../../../src/sync-amenities");

test("station directories preserve alphanumeric codes and exclude town aliases",()=>{
    const stations = directory('var StationsData="BIGN,10510461,EC32,Imlibigha H,HW,Haridwar,Stn Code,Town,HW,Kedarnath";');
    assert.deepEqual([...stations],[["EC32","Imlibigha H"],["HW","Haridwar"]]);
    assert.deepEqual([...ntesDirectory('var arrStationList = [{"code":"HW","name":"HARIDWAR"}];')],[["HW","HARIDWAR"]]);
});

test("the station view merges records and retains false and zero",()=>{
    const db = new DatabaseSync(":memory:");
    try {
        db.exec("CREATE TABLE station_directory(code,name); INSERT INTO station_directory VALUES('ASN','Asansol'),('ZZ','Unknown')");
        for (const source of ["raildrishti","irpsm","zonal"]) {
            db.exec("CREATE TABLE "+source+"_amenities(code,fetched,payload)");
        }
        db.prepare("INSERT INTO raildrishti_amenities VALUES('ASN',1,?)").run(JSON.stringify({subwayCount:0,wheelchairAvailable:false}));
        db.prepare("INSERT INTO irpsm_amenities VALUES('ASN',2,?)").run(JSON.stringify({subwayCount:2,wheelchairAvailable:true,liftCount:4}));
        createView(db);
        const rows = db.prepare("SELECT * FROM station_amenities_latest").all();
        assert.equal(rows.length,1);
        assert.equal(rows[0].irpsm_at,2);
        const data = JSON.parse(rows[0].payload);
        assert.equal(data.subwayCount,0);
        assert.equal(data.wheelchairAvailable,false);
        assert.equal(data.liftCount,4);
        assert.equal(data.parkingAvailable,null);
    } finally { db.close(); }
});

test("Rail Drishti associates each batch reply with its requested code",async t=>{
    const {batch} = require("../../../../src/common/provider/RailDrishti/amenities");
    t.mock.method(globalThis,"fetch",async (url,options)=>{
        if (url.endsWith("raildrishtiv3/")) return new Response("stations");
        if (url.endsWith("generateId.dwr")) return new Response('handleCallback("0","0","test");');
        assert.match(options.body,/callCount=3/);
        return new Response('handleCallback("1","1",{ammenSummary:{fob:2},stncode:"BBS",stnname:""});'+
            'handleCallback("1","0",{ammenSummary:null,stncode:"XYZ",stnname:""});'+
            'handleCallback("1","2",{ammenSummary:{fob:9},stncode:"AAA",stnname:""});');
    });
    const [missing,valid,mismatch] = await batch(["XYZ","BBS","ASN"]);
    assert.equal(missing.error.code,"STATION_NOT_FOUND");
    assert.equal(valid.data.footOverBridgeCount,2);
    assert.equal(mismatch.error.code,"SERVICE_UNAVAILABLE");
});

test("the station classification importer excludes proposals and unmatched rows",()=>{
    const {readPage} = require("../../../../src/common/provider/ZonalRailways/categories");
    const item = (str,x,y)=>({str,transform:[1,0,0,1,x,y]});
    assert.deepEqual(readPage([item("ASN",178,600),item("NSG-2",274,600),item("NSG-1",493,600),
        item("HG 3",275,500),item("ABC",178,550)]),[["ASN","NSG2"]]);
});
