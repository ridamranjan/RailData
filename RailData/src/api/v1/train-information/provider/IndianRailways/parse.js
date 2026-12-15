"use strict";

const { ApiError } = require("../../../../../common/error");

function time(value) {
    const match = String(value).trim().match(/^(\d{1,2}):(\d\d)(?::00)?$/);
    if (!match) throw new ApiError("SERVICE_UNAVAILABLE");
    return match[1].padStart(2, "0") + ":" + match[2];
}

function matchesStation(label, stop) {
    const clean = value => String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
    const code = clean(stop.stationCode);
    const name = clean(stop.stationName);
    const expected = clean(label);
    return [code, name, code + " - " + name, name + " - " + code,
        name + " (" + code + ")", code + " (" + name + ")"].includes(expected);
}

module.exports = function parse(data, trainNumber) {
    if (data?.flag === "NO" || /captcha/i.test(data?.errorMessage ?? "")) {
        throw new ApiError("CAPTCHA_REJECTED");
    }
    if (data?.errorMessage || String(data?.trainNumber) !== trainNumber ||
        !data.trainName || !Array.isArray(data.stationList)) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    const rows = data.stationList.filter(s => !["D", "P"].includes(s.stationStatus));
    const first = rows[0];
    const last = rows.at(-1);
    // Endpoint rows may contain placeholder times. Prefer explicit station identity.
    if (rows.length < 2 ||
        (data.stationFrom ? !matchesStation(data.stationFrom, first)
            : Number(first.stnSerialNumber) !== 1 && /^\d{1,2}:/.test(first.arrivalTime)) ||
        (data.stationTo ? !matchesStation(data.stationTo, last)
            : /^\d{1,2}:/.test(last.departureTime) && last.departureTime !== last.arrivalTime &&
              last.departureTime !== "00:00")) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        .map(day => data["trainRunsOn" + day]);
    return {
        trainNumber, trainName: data.trainName, trainType: data.trainType,
        runningDays: days.every(d => d === "Y" || d === "N")
            ? days.map(d => d === "Y" ? "1" : "0").join("") : null,
        stops: rows.map((s, index) => ({
            name: s.stationName?.trim(), code: s.stationCode?.trim().toUpperCase(),
            day: Number(s.dayCount), distanceKm: Number.parseFloat(s.distance),
            arrival: index === 0 ? null : time(s.arrivalTime),
            departure: index === rows.length - 1 ? null : time(s.departureTime)
        }))
    };
};
