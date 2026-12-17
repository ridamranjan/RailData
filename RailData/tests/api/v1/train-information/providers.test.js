"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const request = require("../../../../src/api/v1/train-information/request");
const db = require("../../../../src/common/trains/database");
const normalize = require("../../../../src/api/v1/train-information/normalize");
const createServer = require("../../../../src/server");
const { DatabaseSync } = require("node:sqlite");

function expire(file, provider) {
    const sql = new DatabaseSync(file);
    try {
        sql.prepare("UPDATE train_information SET fetched_at = ? WHERE provider = ?")
            .run("2000-01-01T00:00:00.000Z", provider);
    } finally { sql.close(); }
}

const table = {
    source_station_code: "AAA", destination_station_code: "BBB",
    trainScheduleDetail: [{
        train_number: "01234", train_name: "Example", run_days: "MON,WED",
        route: [
            { stop: true, station_code: "AAA", station_name: "Alpha", std_min: 1410,
              distance_from_source: 0, day: 1, lat: 22, lng: 88, platform_number: "5" },
            { stop: false },
            { stop: true, station_code: "BBB", station_name: "Beta", sta_min: 1480,
              distance_from_source: 50, day: 2 }
        ]
    }]
};
const pages = {
    RailYatri: '<script id="__NEXT_DATA__">' +
        JSON.stringify({ props: { pageProps: { trainTimeTable: table } } }) + '</script>',
    ConfirmTKT: '<h1>01234 Example: Train Route</h1><table>' +
        [["Total Stops", "2"], ["Service Days", "Mon, Wed"],
         [1, "Alpha - AAA", "Start", "23:30", "-", "5 km", "-", 1],
         [2, "Beta - BBB", "00:40", "End", "-", "51 km", "-", 2]]
            .map(cells => "<tr><td>" + cells.join("</td><td>") + "</td></tr>").join("") + "</table>",
    eRail: '<span class="ts-no">01234</span><span class="ts-name">Example</span>' +
        '<section class="te-routebox"><h3>2 stops</h3><ol class="te-route">' +
        '<li class="te-stop te-src"><div class="te-time"><b>23:30</b></div>' +
        '<div class="te-info"><a>Alpha</a><span class="te-code">AAA</span></div>' +
        '<div class="te-km">0</div></li><li class="te-stop te-pass"></li>' +
        '<li class="te-stop te-dst"><div class="te-time"><b>00:40</b></div>' +
        '<div class="te-info"><a>Beta</a><span class="te-code">BBB</span></div>' +
        '<div class="te-day">Day 2</div><div class="te-km">52</div></li></ol></section>'
};

test("normalizes a midnight halt, class lists and missing metadata", () => {
    const result = normalize({
        trainNumber: "01234", trainName: "Example", runningDays: "Daily",
        reservedClasses: ["SL"], unreservedClasses: ["GEN", "SL"],
        stops: [
            { name: "Alpha", code: "AAA", departure: "23:30", day: 1, distanceKm: 0 },
            { name: "Beta", code: "BBB", arrival: "23:59", departure: "00:04", day: 1, distanceKm: 25 },
            { name: "Gamma", code: "CCC", arrival: "00:40", day: 2, distanceKm: 50 }
        ]
    });
    assert.deepEqual(Object.keys(result), ["success", "data"]);
    assert.equal(result.data.route[1].haltMinutes, 5);
    assert.equal(result.data.route[0].arrival, "--");
    assert.equal(result.data.route[2].departure, "--");
    assert.equal(result.data.trainInfo.train_name_hindi, null);
    assert.deepEqual(result.data.trainInfo.classes, ["SL", "GEN"]);
});

test("HTTP selects exactly one provider, persists separate schedules and preserves prior data on failure", async t => {
    const folder = mkdtempSync(join(tmpdir(), "raildata-"));
    const databaseFile = join(folder, "test.sqlite");
    const server = createServer({ databaseFile });
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        rmSync(folder, { recursive: true, force: true });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = globalThis.fetch;
    const lookup = provider => client("http://127.0.0.1:" + server.address().port +
        "/api/v1/train-information/request/" + provider + "/01234");
    const hosts = [];
    const mock = t.mock.method(globalThis, "fetch", async url => {
        const host = new URL(url).hostname;
        hosts.push(host);
        const provider = { "www.railyatri.in": "RailYatri", "www.confirmtkt.com": "ConfirmTKT",
            "erail.in": "eRail" }[host];
        return new Response(pages[provider]);
    });
    assert.equal((await lookup("unknown")).status, 400);
    for (const provider of Object.keys(pages)) {
        const response = await lookup(provider);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.data.trainInfo.travel_time, "1:10 hrs");
        assert.equal(body.data.route.length, 2);
        assert.deepEqual(db.read(provider, "01234", databaseFile).response, body);
    }
    assert.deepEqual(hosts, ["www.railyatri.in", "www.confirmtkt.com", "erail.in"]);
    const saved = db.read("RailYatri", "01234", databaseFile);
    assert.equal(saved.response.data.trainInfo.running_days, "1010000");
    assert.equal(saved.response.data.route[0].coordinates.longitude, 88);
    assert.equal(saved.response.data.trainInfo.total_distance, 50);
    assert.equal(db.read("ConfirmTKT", "01234", databaseFile).response.data.trainInfo.total_distance, 51);
    assert.equal(db.read("eRail", "01234", databaseFile).response.data.trainInfo.total_distance, 52);
    assert.equal(db.read("NTES", "01234", databaseFile), null);
    mock.mock.mockImplementation(async () => new Response("unavailable", { status: 503 }));
    assert.equal((await lookup("RailYatri")).status, 200);
    assert.equal(mock.mock.callCount(), 3);
    assert.deepEqual(db.read("RailYatri", "01234", databaseFile), saved);
    expire(databaseFile,"RailYatri");
    assert.equal((await lookup("RailYatri")).status, 502);
    assert.equal(mock.mock.callCount(), 4);
    assert.equal(db.read("RailYatri", "01234", databaseFile), null);
    const sql = new DatabaseSync(databaseFile,{readOnly:true});
    try {
        const old = sql.prepare("SELECT payload FROM train_information WHERE provider='RailYatri'").get();
        assert.deepEqual(JSON.parse(old.payload),saved.response);
    } finally { sql.close(); }
    mock.mock.mockImplementation(async () => new Response(pages.RailYatri));
    assert.equal((await lookup("RailYatri")).status,200);
    assert.equal(mock.mock.callCount(),5);
    assert.ok(db.read("RailYatri","01234",databaseFile));
    await assert.rejects(request("01234", { provider: "unknown" }), { code: "BAD_REQUEST" });
});

test("Consensus checks all five providers and only fetches missing or expired schedules", async t => {
    const folder = mkdtempSync(join(tmpdir(), "raildata-consensus-"));
    const databaseFile = join(folder, "test.sqlite");
    const server = createServer({ databaseFile });
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        rmSync(folder, { recursive: true, force: true });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = globalThis.fetch;
    const lookup = path => client("http://127.0.0.1:" + server.address().port + "/api/v1/train-information/" + path);
    const hosts = [];
    let online = true;
    t.mock.method(globalThis, "fetch", async url => {
        const host = new URL(url).hostname;
        hosts.push(host);
        const source = {"www.railyatri.in":"RailYatri","erail.in":"eRail"}[host];
        return online && source ? new Response(pages[source]) : new Response("", {status:503});
    });
    assert.equal((await lookup("request/Consensus/00000")).status,400);
    assert.equal(hosts.length,0);
    for (const path of ["request/consensus/01234","01234"]) {
        const response = await lookup(path);
        assert.equal(response.status,200);
        const body = await response.json();
        assert.equal(body.data.trainInfo.total_distance,50);
        assert.deepEqual(Object.keys(body),["success","data"]);
        const expected = ["enquiry.indianrail.gov.in","www.confirmtkt.com","www.indianrail.gov.in"];
        if (path.startsWith("request")) expected.push("erail.in","www.railyatri.in");
        assert.deepEqual(hosts.splice(0).sort(),expected.sort());
        const saved = db.read("eRail","01234",databaseFile).response;
        saved.data.trainInfo.total_distance = 999;
        db.save("NTES",saved,databaseFile);
        expire(databaseFile,"NTES");
    }
    expire(databaseFile,"RailYatri");
    expire(databaseFile,"eRail");
    online = false;
    assert.equal((await lookup("request/Consensus/01234")).status,502);
    assert.equal(hosts.length,5);
    const logs = await (await client("http://127.0.0.1:" + server.address().port + "/logs/data")).json();
    assert.equal(logs.length,4);
    assert.deepEqual(logs.map(row=>row.requestCount),[5,5,5,1]);
    assert.equal(logs[3].providers,undefined);
    assert.deepEqual(logs[1].providers.filter(p=>p.source==="local").map(p=>p.provider),["RailYatri","eRail"]);
    for (const row of logs.slice(0,3)) {
        assert.deepEqual(row.providers.map(p=>p.provider),request.providers);
        assert.deepEqual(row.providers.map(p=>p.status),row.status === 502 ? [503,503,503,503,503] : [503,503,200,503,200]);
        assert.ok(row.providers.every(p=>p.duration >= 0 && p.duration <= row.duration));
    }
    assert.deepEqual(db.readAll("01234",databaseFile),[]);
});

test("Seqential tries one provider at a time, stops on success and logs only attempts", async t => {
    const folder = mkdtempSync(join(tmpdir(), "raildata-seqential-"));
    const databaseFile = join(folder, "test.sqlite");
    const server = createServer({ databaseFile });
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        rmSync(folder, { recursive: true, force: true });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = globalThis.fetch;
    const base = "http://127.0.0.1:" + server.address().port;
    const lookup = () => client(base + "/api/v1/train-information/request/seqential/01234");
    const hosts = [];
    let active = 0, peak = 0, online = true;
    t.mock.method(globalThis, "fetch", async url => {
        const host = new URL(url).hostname;
        hosts.push(host);
        peak = Math.max(peak, ++active);
        await new Promise(resolve => setImmediate(resolve));
        active--;
        return online && host === "erail.in" ? new Response(pages.eRail) : new Response("", {status:503});
    });
    const order = ["www.indianrail.gov.in","enquiry.indianrail.gov.in","www.confirmtkt.com","erail.in","www.railyatri.in"];
    const result = await lookup();
    assert.equal(result.status,200);
    assert.equal((await result.json()).data.trainInfo.total_distance,52);
    assert.deepEqual(hosts.splice(0),order.slice(0,4));
    const [log] = await (await client(base + "/logs/data")).json();
    assert.equal(log.requestCount,4);
    assert.deepEqual(log.providers.map(p=>p.status),[503,503,503,200]);
    online = false;
    const saved = db.read("eRail","01234",databaseFile).response;
    db.save("IndianRailways",saved,databaseFile);
    assert.equal((await lookup()).status,200);
    assert.deepEqual(hosts,[]);
    expire(databaseFile,"IndianRailways");
    expire(databaseFile,"eRail");
    assert.equal((await lookup()).status,502);
    assert.deepEqual(hosts,order);
    assert.equal(peak,1);
});

test("Seqential stops when the caller aborts", async t => {
    const controller = new AbortController();
    const providerLog = [];
    t.mock.method(globalThis, "fetch", async () => {
        controller.abort();
        throw controller.signal.reason;
    });
    await assert.rejects(request("01234", {provider:"Seqential", databaseFile:":memory:",
        signal:controller.signal, providerLog}), {name:"AbortError"});
    assert.deepEqual(providerLog.map(p=>p.provider),["IndianRailways"]);
});
