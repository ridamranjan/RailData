"use strict";

const { load } = require("cheerio");
const fetchData = require("../../../../../common/fetch");
const { ApiError } = require("../../../../../common/error");

module.exports = async function request(trainNumber, options) {
    const html = await fetchData("https://erail.in/train-enquiry/" + trainNumber + "?view_mode=m",
        { ...options, responseType: "text" });
    const $ = load(html);
    const nodes = $(".te-route .te-stop:not(.te-pass)");
    const count = $(".te-routebox h3").text().match(/(\d+)\s+stops/i)?.[1];
    if ($(".ts-no").first().text().trim() !== trainNumber || Number(count) !== nodes.length ||
        !nodes.first().hasClass("te-src") || !nodes.last().hasClass("te-dst")) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    let day = 1;
    const stops = nodes.toArray().map(node => {
        const text = selector => $(node).find(selector).first().text().trim();
        const dayLabel = text(".te-day").match(/Day\s+(\d+)/i);
        if (dayLabel) day = Number(dayLabel[1]);
        const first = $(node).hasClass("te-src");
        const last = $(node).hasClass("te-dst");
        return {
            name: text(".te-info > a"), code: text(".te-code"), day,
            arrival: first ? null : text(".te-time b"),
            departure: last ? null : text(first ? ".te-time b" : ".te-time span"),
            distanceKm: parseFloat(text(".te-km")),
            platform: text(".te-meta").match(/PF\s+(\d+)/)?.[1]
        };
    });
    return {
        trainNumber, trainName: $(".ts-name").first().text().trim(),
        trainType: $(".ts-type").first().text().trim(),
        runningDays: $(".ts-days span").toArray().map(el => $(el).hasClass("on") ? "1" : "0").join(""),
        stops
    };
};
