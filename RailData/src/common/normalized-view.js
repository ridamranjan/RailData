"use strict";

const { runningDays, weekdays } = require("./trains/running-days");
const { stationReader } = require("./stations/database");
const adapt = require("./normalization/adapters");
const { upper, numeric, date, pair } = require("./normalization/fields");
const { DatabaseSync } = require("node:sqlite");
const { existsSync } = require("node:fs");
const { filename } = require("./trains/consensus");

// Keep saved schedule details separate from live observations and segment durations.
function summaries(numbers, databaseFile) {
    const file = filename(databaseFile);
    if (!numbers.size || !existsSync(file)) return {};
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        const rows = db.prepare(`SELECT train_no, train_type, running_days, source_departure,
            travel_minutes, fetched_at FROM schedules WHERE train_no IN (SELECT value FROM json_each(?))`);
        return Object.fromEntries(
            rows.all(JSON.stringify([...numbers])).map(row => [
                row.train_no,
                {
                    trainType: upper(row.train_type),
                    runningDays: row.running_days ? weekdays(row.running_days) : null,
                    sourceDeparture: row.source_departure,
                    travelMinutes: row.travel_minutes,
                    fetchedAt: row.fetched_at,
                },
            ]),
        );
    } finally {
        db.close();
    }
}

function normalizedView(endpoint, data, { databaseFile, stationCode, directory } = {}) {
    const stations = new Map();
    const checkedPoints = new Set();
    const numbers = new Set();
    let reader = directory;
    function station(code, name, point) {
        code = upper(code);
        if (!/^[A-Z0-9]{1,6}$/.test(code ?? "")) return null;
        if (!stations.has(code)) {
            reader ??= stationReader(databaseFile);
            const local = reader.get(code);
            const coordinates = pair(local?.lat, local?.lon);
            stations.set(code, {
                stationCode: code,
                stationName: upper(name) ?? upper(local?.stationName),
                coordinates,
                coordinateSource: coordinates ? "directory" : null,
            });
        }
        const entry = stations.get(code);
        entry.stationName ??= upper(name);
        // The reader holds a single snapshot. Only the first valid point needs a review check.
        if (point && !checkedPoints.has(code)) {
            checkedPoints.add(code);
            if (!reader.underReview(code)) {
                entry.coordinates = point;
                entry.coordinateSource = "response";
            }
        }
        return code;
    }

    function project(value, key) {
        if (Array.isArray(value)) return value.map(item => project(item, key));
        if (!value || typeof value !== "object") return value;
        const row = { ...value };
        for (const field of Object.keys(row)) {
            const child = row[field];
            if (child && typeof child === "object") row[field] = project(child, field);
        }
        if (row.trainNo != null) {
            const number = String(row.trainNo).trim();
            row.trainNo = /^\d{1,5}$/.test(number) ? number.padStart(5, "0") : number;
            numbers.add(row.trainNo);
        }
        if (Array.isArray(row.trainNumbers)) for (const number of row.trainNumbers) numbers.add(number);
        for (const field of [
            "trainName",
            "trainType",
            "sourceName",
            "destinationName",
            "destName",
            "fromName",
            "toName",
        ]) {
            if (field in row) row[field] = upper(row[field]);
        }
        for (const field of [
            "journeyDate",
            "runDate",
            "date",
            "trainStartDate",
            "chartingDate",
            "firstDate",
            "lastDate",
        ]) {
            if (field in row) row[field] = date(row[field]);
        }
        if ("daysOfRun" in row || "runningDays" in row) {
            const mask = runningDays(row.runningDays ?? row.daysOfRun);
            row.runningDays = mask ? weekdays(mask) : null;
            delete row.daysOfRun;
        }
        if (
            typeof row.classes === "string" ||
            (Array.isArray(row.classes) && row.classes.every(c => typeof c === "string"))
        ) {
            const classes = Array.isArray(row.classes) ? row.classes : row.classes.split(",");
            row.classes = [...new Set(classes.map(upper).filter(Boolean))];
        }
        if ("platform" in row || "platformNumber" in row || "isHalt" in row) {
            const platform = String(row.platformNumber ?? row.platform ?? "").trim();
            row.platformNumber = ["", "0", "--"].includes(platform) ? null : platform;
            delete row.platform;
        }
        if ("distanceKm" in row) row.distanceKm = numeric(row.distanceKm);
        if (row.code && ["source", "destination", "currentStation", "upcomingStation"].includes(key)) {
            row.stationCode = row.code;
            row.stationName = row.name;
            delete row.code;
            delete row.name;
        }
        if (row.stationCode) {
            const point =
                pair(row.coordinates?.latitude, row.coordinates?.longitude) ?? pair(row.lat, row.lon);
            row.stationCode = station(row.stationCode, row.stationName, point);
            row.stationName = upper(row.stationName) ?? stations.get(row.stationCode)?.stationName ?? null;
            delete row.coordinates;
            delete row.lat;
            delete row.lon;
        }
        for (const field of [
            "from",
            "to",
            "via",
            "station",
            "source",
            "destination",
            "boardingStation",
            "currentStationCode",
            "chartingStation",
            "nextChartingStation",
            "destinationStation",
            "bookingRemote",
        ]) {
            if (typeof row[field] === "string") {
                const name = row[field + "Name"] ?? (field === "destination" ? row.destName : null);
                row[field] = station(row[field], name) ?? row[field];
            }
        }
        return row;
    }

    try {
        const result = project(adapt(endpoint, data, stationCode));
        return {
            data: result,
            stations: Object.fromEntries(stations),
            consensusSchedules: summaries(numbers, databaseFile),
        };
    } finally {
        if (!directory) reader?.close();
    }
}

// Report dates also appear outside data. Keep the original response intact for other views.
function response(endpoint, value, options) {
    const result = { ...value, ...normalizedView(endpoint, value.data, options) };
    if (value.scan?.journeyDate) {
        result.scan = { ...value.scan, journeyDate: date(value.scan.journeyDate) };
    }
    if (value.summary?.journeyDates) {
        result.summary = { ...value.summary, journeyDates: value.summary.journeyDates.map(date) };
    }
    return result;
}

module.exports = normalizedView;
module.exports.response = response;
module.exports.date = date;
