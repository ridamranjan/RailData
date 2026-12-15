"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const parse = require("../../../../src/api/v1/train-information/provider/IndianRailways/parse");
const normalize = require("../../../../src/api/v1/train-information/normalize");

const schedule = {
    trainNumber: "12345", trainName: "Example", stationFrom: "Howrah Jn", stationTo: "GHY",
    stationList: [
        { stationCode: "HWH ", stationName: "HOWRAH JN", dayCount: "1", distance: "0",
            arrivalTime: "00:00", departureTime: "16:05", stnSerialNumber: "1" },
        { stationCode: "GHY", stationName: "GUWAHATI", dayCount: "2", distance: "998",
            arrivalTime: "09:40", departureTime: "09:40" }
    ]
};

test("IndianRailways accepts endpoint names, codes and placeholder times", () => {
    for (const stationFrom of ["Howrah Jn", "HWH", "HOWRAH JN (HWH)", "HWH - HOWRAH JN"]) {
        const { data } = normalize(parse({ ...schedule, stationFrom }, "12345"));
        assert.equal(data.route[0].arrival, "--");
        assert.equal(data.route[1].departure, "--");
        assert.equal(data.trainInfo.from_stn_code, "HWH");
        assert.equal(data.trainInfo.travel_time, "17:35 hrs");
    }
});

test("IndianRailways rejects mismatched endpoints and incomplete schedules", () => {
    for (const change of [{ stationFrom: "NDLS" }, { stationTo: "BWN" },
        { stationList: schedule.stationList.slice(0, 1) }]) {
        assert.throws(() => parse({ ...schedule, ...change }, "12345"), { code: "SERVICE_UNAVAILABLE" });
    }
});
