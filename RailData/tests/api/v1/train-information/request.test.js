"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const request = require("../../../../src/api/v1/train-information/request");
const parse = require("../../../../src/common/provider/NTES/parse");

const html = [
    ["01234 TEST EXPRESS"],
    ["Days of Run: Daily", "Type: EXPRESS"],
    ["Sr.", "Station", "Day", "Arr. Dep.", "Halt", "Dist."],
    ["1", "ALPHA<br>AAA", "1", "SRC 23:20", "", "0"],
    ["2", "BETA BBB", "2", "00:20 00:21", "1 Min", "50"],
    ["3", "GAMMA CCC", "2", "01:45 DSTN", "", "110"]
].map(row => "<tr><td>" + row.join("</td><td>") + "</td></tr>").join("");

test("NTES resolves a code-only stop only when the station profile confirms it", t => {
    const profiles = require("../../../../src/common/stations/profiles");
    t.mock.method(profiles, "details", code => ({ stationName: code === "BBB" ? "Beta" : null }));
    const route = parse(html.replace("BETA BBB", "<br>BBB &nbsp; Train Reversal Point(1)"), "01234");
    assert.equal(route.stops[1].directionChangeCount, 1);
    assert.equal(route.stops[1].name, "Beta");
    assert.equal(route.stops[1].code, "BBB");
    assert.throws(() => parse(html.replace("BETA BBB", "<br>XXX"), "01234"), {code:"SERVICE_UNAVAILABLE"});
});

test("rejects invalid train numbers before fetching", async t => {
    const mock = t.mock.method(globalThis, "fetch", () => assert.fail());
    for (const number of ["00000", "1234", "123456", "abcde", 12345, null]) {
        await assert.rejects(request(number), { code: "INVALID_TRAIN_NUMBER" });
    }
    assert.equal(mock.mock.callCount(), 0);
});

test("submits the NTES form and preserves leading zeros and overnight journeys", async t => {
    let calls = 0;
    t.mock.method(globalThis, "fetch", async (url, init) => {
        const path = new URL(url);
        assert.equal(path.origin, "https://enquiry.indianrail.gov.in");
        calls++;
        if (calls === 1) return new Response("", { headers: { "Set-Cookie": "test=mock; Path=/" } });
        assert.equal(init.headers.cookie, "test=mock");
        if (calls === 2) {
            assert.equal(path.pathname, "/mntes/GetCSRFToken");
            return Response.json(["testField", "mock"]);
        }
        assert.equal(init.method, "POST");
        assert.equal(path.searchParams.get("opt"), "TrainServiceSchedule");
        assert.equal(path.searchParams.get("trainNo"), "01234");
        assert.equal(init.body.get("trainNo"), "01234");
        assert.equal(init.body.get("testField"), "mock");
        return new Response(html);
    });
    const result = await request("01234", { databaseFile: ":memory:" });
    assert.equal(calls, 3);
    assert.equal(result.data.trainInfo.train_no, "01234");
    assert.equal(result.data.trainInfo.train_name, "TEST EXPRESS");
    assert.equal(result.data.trainInfo.from_stn_code, "AAA");
    assert.equal(result.data.trainInfo.to_stn_code, "CCC");
    assert.equal(result.data.trainInfo.destination_day, 2);
    assert.equal(result.data.route.length, 3);
    assert.equal(result.data.trainInfo.total_distance, 110);
});

test("rejects mismatched, missing and truncated schedules", () => {
    for (const page of ["", html.replace("01234", "98765"), html.split("GAMMA")[0]]) {
        assert.throws(() => parse(page, "01234"), { code: "SERVICE_UNAVAILABLE" });
    }
});

test("stops before submitting an invalid form session", async t => {
    const mock = t.mock.method(globalThis, "fetch", async () => new Response("<html></html>"));
    await assert.rejects(request("01234", { databaseFile: ":memory:" }), { code: "SERVICE_UNAVAILABLE" });
    assert.equal(mock.mock.callCount(), 2);
});

test("NTES separates train reversal labels from station codes", () => {
    const schedule = parse(html.replace("BETA BBB","TITLAGARH TIG Train Reversal Point(2)"),"01234");
    assert.equal(schedule.stops[1].name,"TITLAGARH");
    assert.equal(schedule.stops[1].code,"TIG");
    assert.equal(schedule.stops[1].directionChangeCount,2);
});
