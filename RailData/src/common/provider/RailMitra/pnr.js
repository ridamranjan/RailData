"use strict";

const {load} = require("cheerio");
const fetchData = require("../../fetch");
const {ApiError} = require("../../error");

const clean = value => value.replace(/\s+/g," ").trim() || null;

module.exports = async function requestPnr(pnr, {signal} = {}) {
    let html;
    try {
        html = await fetchData("https://www.railmitra.com/pnr-status?" + new URLSearchParams({pnr}), {
            cache:"no-store", redirect:"manual", responseType:"text", timeoutMs:20000, signal
        });
    } catch (error) {
        signal?.throwIfAborted();
        // RailMitra redirects failed enquiries back to its form. Keep redirects blocked.
        if (error.status>=300 && error.status<400) {
            throw new ApiError("SERVICE_UNAVAILABLE");
        }
        throw error;
    }
    const $ = load(html);
    const section = $(".pnr-result-section").first();
    const heading = section.find("div.pnr-train-info").first();
    const statusHeader = heading.closest(".card-header");
    const train = clean(heading.find("strong.pnr-train-info").text())?.match(/^(\d{5})\s*[-–:]?\s*(.*)$/);
    if (clean(heading.find(".badge").first().text()) !== pnr || !train) {
        const error = section.find(".alert-danger,.alert-warning").text();
        if (/invalid pnr|pnr.*(?:not valid|not found|flushed)/i.test(error)) throw new ApiError("NOT_FOUND");
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    const stations = section.find(".pnr-station-name").map((_,item)=>{
        const name = $(item);
        return {name:clean(name.text()),time:clean(name.siblings(".pnr-time").text()),date:clean(name.siblings("small").text())};
    }).get();
    const passengerStatus = section.find(".pnr-passenger-info").map((index,item)=>{
        const row = $(item);
        return {number:index+1,booked:clean(row.children("span").text().replace(/^Booking\s*:\s*/i,"")),
            current:clean(row.next().children(".badge").text())};
    }).get();
    if (stations.length !== 2 || !passengerStatus.length || passengerStatus.some(passenger=>!passenger.current)) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    const data = {
        provider:"RailMitra", trainNumber:train[1], trainName:clean(train[2]),
        chartLabel:clean(statusHeader.find(".badge").last().text()),
        boarding:stations[0], destination:stations[1],
        duration:clean(section.find(".pnr-duration").first().text()), passengerStatus
    };
    if (JSON.stringify(data).includes(pnr)) throw new ApiError("SERVICE_UNAVAILABLE");
    return {success:true,data:{...data,pnr}};
};
