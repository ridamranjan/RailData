"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {mkdtempSync,rmSync} = require("node:fs");
const {tmpdir} = require("node:os");
const {join} = require("node:path");
const {DatabaseSync} = require("node:sqlite");
const createServer = require("../../../../src/server");
const normalize = require("../../../../src/api/v1/station-amenities/normalize");

const sample = {
    "stationCategory": "NSG1 (A1)",
    "platforms": "1, 2 , 3 , 4",
    "dailyPassengerCount": 60668,
    "footOverBridgeCount": 2,
    "subwayCount": 0,
    "atmCount": 2,
    "toiletCount": 66,
    "retiringRoomCount": 8,
    "waitingRoomSeatCount": 235,
    "seatingCapacity": 2618,
    "escalatorCount": 1,
    "wheelchairAvailable": true,
    "enquiryOfficeCount": 2,
    "bookingWindowCount": 14,
    "concourseArea": 5889,
    "foodPlazaAvailable": true,
    "electronicTrainDisplayAvailable": true,
    "fanCount": 261,
    "liftCount": 6,
    "waterFacilityCount": 267,
    "parkingAvailable": true,
    "entryCount": 2,
    "exitCount": 2,
    "passengerReservationWindowAvailable": true,
    "cashCoinSmartCardTicketVendingMachineAvailable": false
};

test("station amenities exposes only typed public fields",()=>{
    assert.deepEqual(normalize({...sample,internal:"extra"}),{success:true,data:sample});
    const {data} = normalize({platforms:"1",parkingAvailable:false});
    assert.equal(data.parkingAvailable,false);
    assert.equal(data.liftCount,null);
    assert.throws(()=>normalize({}),{code:"SERVICE_UNAVAILABLE"});
});

test("station routes validate codes and refresh expired records using Rail Drishti",async t=>{
    const dir = mkdtempSync(join(tmpdir(),"rail-amenities-"));
    const databaseFile = join(dir,"test.sqlite");
    const server = createServer({databaseFile});
    t.after(()=>{
        server.close();
        rmSync(dir,{recursive:true,force:true});
    });
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const client = globalThis.fetch;
    const get = path=>client("http://127.0.0.1:"+server.address().port+"/api/v1/station-amenities/"+path);
    const mock = t.mock.method(globalThis,"fetch",async (url,options)=>{
        if (new URL(url).hostname === "older.indianrailways.gov.in") return new Response("unavailable");
        if (new URL(url).hostname === "ircep.gov.in") {
            assert.ok(new URL(url).searchParams.has("stnCodeRep"));
            return new Response("report unavailable");
        }
        assert.equal(new URL(url).hostname,"raildrishti.indianrailways.gov.in");
        if (url.endsWith("raildrishtiv3/")) return new Response("station page");
        if (url.endsWith("generateId.dwr")) return new Response('dwr.engine.remote.handleCallback("0","0","unit!~test");');
        assert.ok(url.endsWith("master.getStationDetailsForMap.dwr"));
        assert.ok(options.headers.cookie.includes("DWRSESSIONID=unit!~test"));
        const code = options.body.match(/c0-param0=string:([A-Z]+)/)[1];
        if (code === "ERR") return new Response("private upstream error",{status:500});
        if (code === "LIM") return new Response("",{status:429});
        if (code === "BAD") return new Response("unexpected HTML");
        const fields = code === "ZZZZZ" ? "null" : '{atmNos:2,bookWinNos:19,eOff:1,escalator:2,fob:4,passDay:29206,platforms:"1-2, 3-4",rR:7,seating:1300,stationCategory:"NSG2 (A)",subway:0,toilets:65,wChairAvail:"N",wRSeats:230}';
        return new Response('dwr.engine.remote.handleCallback("1","0",{ammenSummary:'+fields+',stncode:"'+code+'",stnname:""});');
    });
    assert.equal((await get("123")).status,400);
    assert.equal((await get("request/unknown/ASN")).status,400);
    assert.equal((await get("database/RailDrishti/ASN")).status,404);
    assert.equal(mock.mock.callCount(),0);
    for (const path of ["request/RailDrishti/asn","ASN","database/raildrishti/ASN"]) {
        const {data} = await (await get(path)).json();
        assert.equal(data.dailyPassengerCount,29206);
        assert.equal(data.wheelchairAvailable,false);
        assert.equal(data.subwayCount,0);
        assert.equal(data.liftCount,null);
        assert.equal(Object.keys(data).length,25);
    }
    assert.equal(mock.mock.callCount(),7);
    const db = new DatabaseSync(databaseFile);
    db.prepare("INSERT INTO irpsm_amenities VALUES (?,?,?)").run("ASN",Date.now(),
        JSON.stringify({fanCount:143,liftCount:0,parkingAvailable:false,subwayCount:8,wheelchairAvailable:true}));
    db.prepare("INSERT INTO zonal_amenities VALUES (?,?,?)").run("ASN",Date.now(),
        JSON.stringify({passengerReservationWindowAvailable:true}));
    const merged = (await (await get("database/RailDrishti/ASN")).json()).data;
    assert.equal(merged.passengerReservationWindowAvailable,true);
    assert.equal(merged.fanCount,143);
    assert.equal(merged.liftCount,0);
    assert.equal(merged.parkingAvailable,false);
    assert.equal(merged.subwayCount,0);
    assert.equal(merged.wheelchairAvailable,false);
    assert.equal(mock.mock.callCount(),7);
    db.exec("UPDATE raildrishti_amenities SET fetched=0");
    db.close();
    const partial = (await (await get("database/RailDrishti/ASN")).json()).data;
    assert.equal(partial.dailyPassengerCount,null);
    assert.equal(partial.fanCount,143);
    assert.equal((await get("ASN")).status,200);
    assert.equal(mock.mock.callCount(),10);
    for (const [code,status] of [["ZZZZZ",404],["ERR",502],["LIM",429],["BAD",503]]) {
        const res = await get(code);
        assert.equal(res.status,status);
        assert.doesNotMatch(await res.text(),/unit!~test|private upstream/);
    }
});

test("IRPSM uses actual water counts, sums complete platform columns and verifies the station",()=>{
    const {parse} = require("../../../../src/common/provider/IRPSM/amenities");
    const t = (text,x,y)=>({text,x,y});
    const pages = [
        [t("Station Code",37,91),t("ASN",125,91),t("Food Plaza",612,210),t("N",710,210),
            t("Electronic Train Indication",612,176),t("Y",769,176)],
        [t("Fans Nos.",592,107),t("Lift Nos.",706,102),t("BG",64,129),t("9",586,129),t("1",700,129),
            t("BG",64,149),t("51",583,149),t("0",700,149)],
        [t("TAP/HP",302,76),t("80",314,106),t("Actual",41,146),t("116",312,146)],
        [t("Parking/circulatory area with",36,174),t("Yes",230,174),t("No",728,174)]
    ];
    assert.deepEqual(parse(pages,"ASN"),{fanCount:60,liftCount:1,waterFacilityCount:116,
        parkingAvailable:true,foodPlazaAvailable:false,electronicTrainDisplayAvailable:true});
    assert.throws(()=>parse(pages,"NDLS"),{code:"SERVICE_UNAVAILABLE"});
    pages[1].pop();
    assert.equal(parse(pages,"ASN").liftCount,undefined);
});

test("reservation reports require a positive station-specific PRS counter entry",()=>{
    const {parse} = require("../../../../src/common/provider/ZonalRailways/reservations");
    const report = "OFFICES OVER ASANSOL DIVISION 1. ASN (Asansol Station) 5 2";
    assert.ok(parse("ASN",report));
    assert.ok(!parse("RNG",report));
    assert.ok(!parse("ASN",report.replace("Station","City Booking Office")));
    assert.ok(parse("BBS","Station at a Glance (BHUBANESWAR) Booking Counter (PRS) 14"));
    assert.ok(!parse("BBS","Station at a Glance (BHUBANESWAR) Booking Counter (UTS) 9"));
});

test("invalid station fields become null without losing valid values",()=>{
    const {data} = normalize({...sample,stationCategory:"N/A",platforms:" -- ",liftCount:1.5,
        toiletCount:-1,atmCount:"2",wheelchairAvailable:"A",foodPlazaAvailable:1,fanCount:Infinity,
        entryCount:Number.MAX_SAFE_INTEGER+1,exitCount:NaN,concourseArea:32.5});
    for (const key of ["stationCategory","platforms","liftCount","toiletCount","atmCount",
        "wheelchairAvailable","foodPlazaAvailable","fanCount","entryCount","exitCount"]) {
        assert.equal(data[key],null,key);
    }
    assert.equal(data.concourseArea,32.5);
    assert.equal(data.subwayCount,0);
    assert.equal(data.cashCoinSmartCardTicketVendingMachineAvailable,false);
    assert.equal(normalize({platforms:"DN, UP"}).data.platforms,"DN, UP");
});
