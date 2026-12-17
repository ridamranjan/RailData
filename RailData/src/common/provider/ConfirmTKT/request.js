"use strict";

const { load } = require("cheerio");
const fetchData = require("../../fetch");
const { ApiError } = require("../../error");

module.exports = async function request(trainNumber, options) {
    const html = await fetchData("https://www.confirmtkt.com/train-schedule/" + trainNumber,
        { ...options, responseType: "text" });
    const $ = load(html);
    const title = $("h1").first().text().trim().match(/^(\d{5})\s+(.+?):/);
    if (title?.[1] !== trainNumber) throw new ApiError("SERVICE_UNAVAILABLE");
    const info = new Map();
    const stops = [];
    for (const row of $("table tr")) {
        const cells = $(row).children("td").toArray().map(c => $(c).text().trim());
        if (cells.length === 2) info.set(cells[0], cells[1]);
        if (cells.length !== 8 || !/^\d+$/.test(cells[0])) continue;
        const [number, station, arrival, departure, , distance, , day] = cells;
        const parts = station.match(/^(.+) - ([A-Z0-9]+)$/);
        if (!parts || Number(number) !== stops.length + 1) throw new ApiError("SERVICE_UNAVAILABLE");
        stops.push({
            name: parts[1], code: parts[2], day: Number(day), distanceKm: number === "1" && arrival === "Start" ? 0 : parseFloat(distance),
            arrival: arrival === "Start" ? null : arrival,
            departure: departure === "End" ? null : departure
        });
    }
    if (Number(info.get("Total Stops")) !== stops.length) throw new ApiError("SERVICE_UNAVAILABLE");
    return {
        trainNumber, trainName: title[2], trainType: info.get("Type"),
        runningDays: info.get("Service Days"),
        reservedClasses: info.get("Classes")?.split(/,\s*/),
        pantryType: info.get("Pantry") === "No" ? "NONE" : null, stops
    };
};
