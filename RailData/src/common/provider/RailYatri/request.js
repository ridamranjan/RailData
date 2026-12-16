"use strict";

const fetchData = require("../../fetch");
const { ApiError } = require("../../error");

function clock(minutes) {
    if (!Number.isInteger(minutes) || minutes < 0) throw new ApiError("SERVICE_UNAVAILABLE");
    return [Math.floor(minutes / 60) % 24, minutes % 60]
        .map(n => String(n).padStart(2, "0")).join(":");
}

module.exports = async function request(trainNumber, options) {
    const html = await fetchData("https://www.railyatri.in/time-table/" + trainNumber,
        { ...options, responseType: "text" });
    if (typeof html !== "string") throw new ApiError("SERVICE_UNAVAILABLE");
    const json = html.match(/<script id="__NEXT_DATA__"[^>]*>([^<]+)/)?.[1];
    let table;
    try {
        table = JSON.parse(json)?.props?.pageProps?.trainTimeTable;
    } catch {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    // RailYatri also sends an empty object when no timetable is available.
    const details = table?.trainScheduleDetail;
    if (!Array.isArray(details)) throw new ApiError("SERVICE_UNAVAILABLE");
    const detail = details.find(row => String(row?.train_number) === trainNumber);
    if (!Array.isArray(detail?.route) || typeof detail.train_name !== "string") {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    const stops = detail.route.filter(row => row?.stop === true);
    if (stops.some(stop => typeof stop.station_name !== "string")) throw new ApiError("SERVICE_UNAVAILABLE");
    if (!stops.length || stops[0].station_code !== table.source_station_code ||
        stops.at(-1).station_code !== table.destination_station_code) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    return {
        trainNumber, trainName: detail.train_name, trainType: typeof detail.train_type === "string" ? detail.train_type : null,
        runningDays: detail.run_days,
        reservedClasses: Array.isArray(detail.journey_class) ? detail.journey_class.map(c => c?.value).filter(Boolean) : [],
        stops: stops.map((s, i) => ({
            name: s.station_name, code: s.station_code, day: Number(s.day),
            arrival: i === 0 ? null : clock(s.sta_min),
            departure: i === stops.length - 1 ? null : clock(s.std_min),
            distanceKm: parseFloat(s.distance_from_source), platform: s.platform_number,
            latitude: parseFloat(s.lat) || null, longitude: parseFloat(s.lng) || null
        }))
    };
};
