"use strict";

const fetchData = require("../../fetch");
const {ApiError} = require("../../error");

function journeyDate(data) {
    const boarding = /^(\d{2})-(\d{2})-(\d{4})$/.exec(data.boardingStationData?.doj);
    if (boarding) return `${boarding[3]}-${boarding[2]}-${boarding[1]}`;
    const departure = /^(\d{4}-\d{2}-\d{2})T/.exec(data.departureTime);
    if (departure) return departure[1];
    const source = /^(\d{4})(\d{2})(\d{2})$/.exec(data.sourceDoj);
    if (source) return `${source[1]}-${source[2]}-${source[3]}`;
    return null;
}

module.exports = async function requestPnr(pnr, {signal} = {}) {
    const response = await fetchData("https://www.redbus.in/rails/api/getPnrToolKitData", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({mobile: "", pnr}),
        redirect: "error",
        cache: "no-store",
        responseType: "json",
        timeoutMs: 5000,
        signal
    });
    if (String(response?.errorcode) === "712" ||
        (String(response?.errorcode) === "111" && /doesn't exist|flushed/i.test(response.errormsg || response.detailedmsg))) {
        throw new ApiError("NOT_FOUND");
    }

    const data = response?.data ?? response;
    if (String(data?.pnrNo ?? data?.pnrNumber) !== pnr) throw new ApiError("SERVICE_UNAVAILABLE");
    return {
        pnrNumber: pnr,
        trainNumber: data.trainNo ?? data.trainNumber ?? data.train?.number,
        trainName: data.trainName ?? data.train?.name,
        dateOfJourney: data.dateOfJourney ?? data.journeyDate ?? journeyDate(data),
        sourceStation: data.sourceStationCode ?? data.srcCode ?? data.sourceStation,
        destinationStation: data.destinationStationCode ?? data.dstCode ?? data.destinationStation,
        boardingPoint: data.boardingPointCode ?? data.boardingStationData?.stnCode ?? data.boardingPoint,
        journeyClass: data.journeyClass ?? data.travelClass ?? data.class,
        chartStatus: data.chartStatus,
        passengerList: Array.isArray(data.passengers) ? data.passengers.map(p => ({
            bookingStatus: p?.bookingStatus,
            currentStatus: p?.currentStatus,
            currentCoachId: p?.coach ?? p?.coachId,
            currentBerthNo: p?.berthNumber ?? p?.berthNo,
            currentBerthCode: p?.berthCode ?? (p?.berthType === "N/A" ? null : p?.berthType)
        })) : null
    };
};
