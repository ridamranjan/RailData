"use strict";

const fetchData = require("../../fetch");
const {ApiError} = require("../../error");

const text = value => typeof value === "string" && value.trim() ? value.trim() : null;
const station = value => ({code:text(value?.station_code), name:text(value?.station_name),
    time:text(value?.departure_time ?? value?.arrival_time)});

function readGuestResult(html) {
    // The guest result is part of the site's JSON state. Parse it without executing inline scripts.
    const match = /"pnrStatusData"\s*:\s*(null|\{[\s\S]*?\})\s*,\s*"pnrStatusError"\s*:/.exec(html);
    if (!match) throw new ApiError("SERVICE_UNAVAILABLE");
    if (match[1]==="null") {
        const errorState=html.slice(match.index+match[0].length);
        const message=/^\s*\{\s*"error"\s*:\s*"([^"]*)"/.exec(errorState)?.[1];
        if (/flushed pnr|invalid pnr|pnr not (?:found|yet generated|valid)/i.test(message ?? "")) {
            throw new ApiError("NOT_FOUND");
        }
    }
    try {
        return JSON.parse(match[1]);
    } catch {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
}

module.exports = async function requestPnr(pnr, {signal} = {}) {
    // Paytm's public enquiry form uses "-" as its guest path segment.
    const html = await fetchData("https://tickets.paytm.com/trains/pnr-enquiry/" + pnr + "/-?pnr_source=seo", {
        cache:"no-store", redirect:"error", responseType:"text", timeoutMs:10000, signal
    });
    const reply = readGuestResult(html);
    const data = reply?.body;
    if (reply?.status?.result!=="success") {
        if (/invalid|not found|not valid|flushed/i.test(reply?.status?.message?.message ?? "")) throw new ApiError("NOT_FOUND");
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    if (String(data?.pnr_number)!==pnr || !/^\d{5}$/.test(data.train_number) ||
        !Array.isArray(data.pax_info) || !data.pax_info.length) throw new ApiError("SERVICE_UNAVAILABLE");

    const travellers = data.pax_info.map((row,index)=>{
        const currentStatus = text(row?.currentStatusDisplayText) ?? text(row?.currentStatus);
        if (!currentStatus) throw new ApiError("SERVICE_UNAVAILABLE");
        return {number:index+1,bookingStatus:text(row.bookingStatus),currentStatus,
            bookingBerth:text(row.bookingBerthNo),currentBerth:text(row.currentBerthNo)};
    });
    const result = {
        provider:"PaytmTickets", trainNumber:data.train_number, trainName:text(data.train_name),
        journeyDate:text(data.date), travelClass:text(data.class), quota:text(data.quota),
        boardingStation:station(data.boarding_station), reservationUpto:station(data.reservation_upto),
        chartPrepared:typeof data.chart_prepared==="boolean" ? data.chart_prepared : null,
        lastUpdated:text(data.last_updated_at), travellers
    };
    if (JSON.stringify(result).includes(pnr)) throw new ApiError("SERVICE_UNAVAILABLE");
    return {success:true,data:{...result,pnrNumber:pnr}};
};
