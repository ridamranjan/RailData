"use strict";

const fetchData = require("../../fetch");
const { ApiError } = require("../../error");

function parse(response, trainNo, date) {
    const data = response?.data ?? response;
    if (String(data?.trainNumber ?? data?.trainNo) !== trainNo ||
        data.consideredRunningDate !== date.replaceAll("-", "") ||
        !Array.isArray(data.stations) || !data.stations.length) {
        throw new ApiError("NOT_FOUND");
    }

    const state = data.runningStatus?.status?.toLowerCase();
    const status = state === "scheduled" ? "not_started" : state === "reached" ? "completed" :
        state === "cancelled" ? "cancelled" : data.currentlyAtCode ? "running" : "unknown";
    const route = [];
    for (const stop of data.stations) {
        route.push({
            stationCode: stop.stationCode,
            stationName: stop.stationName,
            distanceKm: stop.originDst,
            platformNumber: stop.platform?.match(/^PLATFORM\s+(\w+)$/i)?.[1],
            scheduledArrival: stop.scheduledArrivalTime,
            scheduledDeparture: stop.scheduledDepartureTime,
            [stop.hasArrived || status === "completed" ? "actualArrival" : "estimatedArrival"]: stop.arrivalTime,
            [stop.hasDeparted || status === "completed" ? "actualDeparture" : "estimatedDeparture"]: stop.departureTime
        });
        for (const station of stop.intermediateStations ?? []) {
            route.push({
                stationCode: station.stationCode,
                stationName: station.stationName,
                distanceKm: station.originDst,
                scheduledArrival: station.scheduledTime,
                pass: true
            });
        }
    }
    const stations = route.filter(station => station.stationCode);
    if (!stations.length) throw new ApiError("NOT_FOUND");
    const matches = stations.filter(station => station.stationCode === data.currentlyAtCode);
    const current = status !== "not_started" && matches.length === 1 ? stations.indexOf(matches[0]) : -1;
    return {trainName:data.trainName,route:stations,current,status,
        message:data.runningStatus?.runningStatusMessage,updatedAt:data.ltsLastUpdatedTime};
}

async function lookup(trainNo, date, {signal} = {}) {
    const params = new URLSearchParams({trainNo, doj:date.replaceAll("-", "")});
    const data = await fetchData("https://www.redbus.in/rails/api/getLiveTrainStatus?" + params,
        {signal,responseType:"json"});
    return parse(data, trainNo, date);
}

module.exports = {lookup,parse};
