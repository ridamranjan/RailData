"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const view = require("../../src/common/normalized-view");
const examples = require("../../src/docs/examples");
const { routes } = require("../../src/server/registry");
const isolated = { databaseFile: ":memory:", stationCode: "HWH" };

for (const { slug } of routes) {
    test("normalized view of " + slug + " leaves the original response intact", () => {
        const { data } = slug === "pnr-status" ? examples.consensusPnr : examples[slug];
        const before = structuredClone(data);
        const result = view(slug, data, isolated);
        assert.deepEqual(data, before);
        assert.ok(result.data && result.stations && result.consensusSchedules);
        assert.doesNotThrow(() => JSON.stringify(result));
    });
}

test("booking providers share a passenger schema and omit identifiers", () => {
    // Keep coverage for historical Paytm payloads after its endpoint was retired.
    const paytmPnr = {
        provider: "PaytmTickets",
        pnrNumber: "9999999999",
        trainNumber: "12345",
        trainName: "SARAIGHAT EXP",
        journeyDate: "18-12-2026",
        travelClass: "3A",
        quota: "GN",
        boardingStation: { code: "HWH", name: "Howrah Jn", time: "16:05" },
        reservationUpto: { code: "GHY", name: "Guwahati", time: "09:40" },
        chartPrepared: true,
        lastUpdated: null,
        travellers: [
            { number: 1, bookingStatus: "RAC", currentStatus: "CNF", bookingBerth: "7", currentBerth: "24" },
        ],
    };
    for (const key of [
        "indianRailwaysPnr",
        "paytmPnr",
        "confirmTktPnr",
        "redBusPnr",
        "eRailPnr",
        "consensusPnr",
    ]) {
        const result = view("pnr-status", key === "paytmPnr" ? paytmPnr : examples[key].data, isolated);
        assert.equal(result.data.journeyDate, "2026-12-18");
        assert.equal(result.data.passengers[0].current.status, "CNF");
        assert.equal(result.data.passengers[0].booking.status, "RAC");
        assert.doesNotMatch(JSON.stringify(result), /pnr|9999999999/i);
    }
});

test("NTES and other live providers expose the same stop fields", () => {
    for (const example of [examples["live-train-status"], examples.liveStandard]) {
        const { data } = view("live-train-status", example.data, isolated);
        const stop = data.route[0];
        assert.equal(typeof stop.distanceKm, "number");
        for (const key of [
            "scheduledArrival",
            "actualArrival",
            "estimatedArrival",
            "arrivalDelay",
            "isHalt",
            "position",
        ])
            assert.ok(Object.hasOwn(stop, key));
    }
    const stop = view("live-train-status", examples["live-train-status"].data, isolated).data.route[0];
    assert.equal(stop.scheduledArrival, null);
    assert.equal(stop.departureDelay, 0);
});

test("coach providers retain their source positions and order", () => {
    for (const input of [
        { sequence: ["A1"] },
        { coaches: [{ number: "A1", position: 1 }] },
        { coachPosition: [{ number: "A1", position: "0" }] },
    ]) {
        const { data } = view("coach-layout", input, isolated);
        assert.equal(data.coaches[0].number, "A1");
        assert.equal(data.coaches[0].position, 1);
        if (input.coachPosition) assert.equal(data.coaches[0].providerPosition, 0);
    }
});

test("database and request routes enrich all five providers without modifying saved records", async t => {
    const folder = mkdtempSync(join(tmpdir(), "rail-view-"));
    const databaseFile = join(folder, "test.sqlite");
    const server = require("../../src/server")({ databaseFile });
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        rmSync(folder, { recursive: true, force: true });
    });
    const db = new DatabaseSync(databaseFile);
    db.exec(`CREATE TABLE station_directory(code TEXT, name TEXT);
        CREATE TABLE station_locations(code TEXT, latitude REAL, longitude REAL);
        CREATE TABLE station_location_review(code TEXT);
        INSERT INTO station_directory VALUES ('HWH','Howrah'), ('GHY','Guwahati');
        INSERT INTO station_locations VALUES ('HWH',22,88), ('GHY',26,91);
        INSERT INTO station_location_review VALUES ('GHY')`);
    db.close();
    const saved = structuredClone(examples["train-information"]);
    saved.data.trainInfo.train_no = "01234";
    saved.data.route[0].coordinates = { latitude: 25, longitude: null };
    saved.data.route.push({ stnCode: "GHY", coordinates: { latitude: 26, longitude: 91 } });
    const sql = new DatabaseSync(databaseFile + ".consensus.sqlite");
    sql.exec(`CREATE TABLE schedules(train_no, train_type, running_days, source_departure, travel_minutes, fetched_at);
        INSERT INTO schedules VALUES ('01234','Express','1000000','16:05',1055,'2026-12-18')`);
    sql.close();
    const client = globalThis.fetch;
    const outbound = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network request"));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + server.address().port + "/api/v1/train-information/";
    const headers = { "X-RailData-View": "normalized" };
    for (const provider of require("../../src/common/provider").keys()) {
        require("../../src/common/trains/database").save(provider, saved, databaseFile);
        for (const mode of ["database", "request"]) {
            const url = base + mode + "/" + provider + "/01234";
            const response = await client(url, { headers });
            assert.equal(response.status, 200);
            assert.match(response.headers.get("vary"), /X-RailData-View/);
            const { data, stations, consensusSchedules } = await response.json();
            assert.equal(data.trainNo, "01234");
            assert.equal(data.travelMinutes, 1055);
            assert.equal(data.route[0].arrival, null);
            assert.equal(data.route[0].distanceKm, 0);
            assert.deepEqual(stations.HWH.coordinates, { latitude: 22, longitude: 88 });
            assert.equal(stations.GHY.coordinates, null);
            assert.deepEqual(consensusSchedules["01234"].runningDays, ["MON"]);
            assert.deepEqual(await (await client(url)).json(), saved);
        }
    }
    const error = await client(base + "database/NTES/00000", { headers });
    assert.equal(error.status, 400);
    assert.equal((await error.json()).success, false);
    assert.equal(outbound.mock.callCount(), 0);
});

test("fare sources distinguish missing charges from zero and keep quoted totals", () => {
    for (const provider of [undefined, "ConfirmTKT", "ixigo"]) {
        const input = { totalFare: 500, breakdown: { dynamicFare: 0 } };
        if (provider) input.provider = provider;
        const { data } = view("train-fare", input, isolated);
        assert.equal(data.provider, provider ?? "IndianRailways");
        assert.equal(data.totalFare, 500);
        assert.equal(data.breakdown.dynamicFare, 0);
        assert.equal(data.breakdown.baseFare, null);
    }
});

test("dates, masks, classes and source coordinates use a consistent representation", () => {
    const { data, stations } = view(
        "live-train-map",
        {
            trains: [
                {
                    trainNo: "00961",
                    journeyDate: "29-02-2024",
                    classes: "sl, GEN,SL",
                    runningDays: "1010000",
                    currentStation: { code: "abc", name: "  Example  Jn ", lat: 21, lon: 80 },
                    upcomingStation: { code: "A12345", name: "Another", lat: 0, lon: 80 },
                },
            ],
        },
        isolated,
    );
    assert.equal(data.trains[0].journeyDate, "2024-02-29");
    assert.equal(view.date("29-Feb-2025"), null);
    assert.deepEqual(data.trains[0].classes, ["SL", "GEN"]);
    assert.deepEqual(data.trains[0].runningDays, ["MON", "WED"]);
    assert.equal(stations.ABC.stationName, "EXAMPLE JN");
    assert.equal(stations.ABC.coordinateSource, "response");
    assert.equal(stations.A12345.coordinates, null);
});

test("normalized reports preserve the original envelope and normalize dates outside data", () => {
    const report = {
        success: true,
        scan: { journeyDate: "18-Dec-2026", complete: true },
        summary: { journeyDates: ["18-12-2026", "31-02-2026"], total: 2 },
        data: [],
    };
    const before = structuredClone(report);
    const result = view.response("cancelled-trains", report, isolated);
    assert.deepEqual(result.scan, { journeyDate: "2026-12-18", complete: true });
    assert.deepEqual(result.summary, { journeyDates: ["2026-12-18", null], total: 2 });
    assert.deepEqual(report, before);
});

test("repeated station points respect the first valid observation and the current review snapshot", () => {
    const checks = [];
    const directory = {
        get: () => null,
        underReview(code) {
            checks.push(code);
            return code === "ABC";
        },
    };
    const data = {
        trains: [0, 21, 22].map(lat => ({
            currentStation: { code: "abc", lat, lon: 80 },
            upcomingStation: { code: "xyz", lat, lon: 81 },
        })),
    };
    const result = view("live-train-map", data, { ...isolated, directory });
    assert.deepEqual(checks, ["ABC", "XYZ"]);
    assert.equal(result.stations.ABC.coordinates, null);
    assert.deepEqual(result.stations.XYZ.coordinates, { latitude: 21, longitude: 81 });
    directory.underReview = () => false;
    const next = view("live-train-map", data, { ...isolated, directory });
    assert.deepEqual(next.stations.ABC.coordinates, { latitude: 21, longitude: 80 });
});
