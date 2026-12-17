"use strict";

const { ApiError } = require("../../error");

function cellText(html) {
    return html.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ")
        .replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
}

module.exports = function parseSchedule(html, trainNumber) {
    const rows = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
        .split(/<\/tr>/i)
        .map(row => Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),
            match => cellText(match[1])));
    const start = rows.findIndex(row => row.some(cell => cell.startsWith(trainNumber + " ")));
    if (start < 0) {
        const content = html.replace(/<!--[\s\S]*?-->/g," ").replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi," ");
        if (/<h4\b[^>]*>\s*Invalid input\s*!+\s*<\/h4>/i.test(content))
            throw new ApiError("TRAIN_NOT_FOUND");
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    const title = rows[start].find(cell => cell.startsWith(trainNumber + " "));
    const header = rows.findIndex((row, i) => i > start && row[1] === "Station" && row[2] === "Day");
    if (header < 0) throw new ApiError("SERVICE_UNAVAILABLE");

    const fields = rows.slice(start + 1, header).flat();
    const field = label => fields.find(cell => cell.startsWith(label))?.split(/:\s*(.*)/)[1] || null;
    const classes = label => field(label)?.split(/\s*,\s*/) ?? [];
    const stops = [];
    for (const row of rows.slice(header + 1)) {
        const [number, station, day, times, , distance] = row;
        if (number !== String(stops.length + 1)) break;
        let parts = station?.match(/^(.+) ([A-Z0-9]+)(?: Train Reversal Point\((\d+)\))?$/);
        // Some NTES rows contain only the station code in the second line.
        if (!parts) {
            const codeOnly = station?.match(/^([A-Z0-9]{1,6})(?: Train Reversal Point\((\d+)\))?$/);
            const name = codeOnly && require("../../stations/profiles").details(codeOnly[1]).stationName;
            if (name) parts = [station, name, codeOnly[1], codeOnly[2]];
        }
        const clock = times?.match(/^(SRC|\d\d:\d\d) (\d\d:\d\d|DSTN)$/);
        if (!parts || !clock || !/^\d+$/.test(day) || !/^\d+$/.test(distance)) {
            throw new ApiError("SERVICE_UNAVAILABLE");
        }
        stops.push({
            name: parts[1], code: parts[2], day: Number(day),
            ...(parts[3] ? {directionChangeCount:Number(parts[3])} : {}),
            arrival: clock[1] === "SRC" ? null : clock[1],
            departure: clock[2] === "DSTN" ? null : clock[2],
            distanceKm: Number(distance)
        });
        if (clock[2] === "DSTN") break;
    }
    const first = stops[0];
    const last = stops.at(-1);
    if (stops.length < 2 || first.arrival !== null || last.departure !== null) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    return {
        stops, trainNumber, trainName: title.slice(6).trim(), trainType: field("Type"),
        source: { name: first.name, code: first.code },
        destination: { name: last.name, code: last.code },
        departureTime: first.departure, arrivalTime: last.arrival,
        journeyDays: last.day, totalDistanceKm: last.distanceKm,
        travelTime: field("Travel Time"), runningDays: field("Days of Run"),
        reservedClasses: classes("Reserved Class"), unreservedClasses: classes("Un-Reserved Class"),
        intermediateStops: stops.length - 2, provider: "NTES", fetchedAt: new Date().toISOString()
    };
};
