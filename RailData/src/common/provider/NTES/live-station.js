"use strict";

const {load} = require("cheerio");
const {ApiError} = require("../../error");
const form = require("./form");
const text = node => node.text().replace(/\s+/g," ").trim();
const invalid = () => new ApiError("SERVICE_UNAVAILABLE");

function timing(cell) {
    const value = text(cell);
    if (/^(Source|Destination)$/i.test(value)) return {marker:/^Source$/i.test(value)?"SRC":"DSTN"};
    if (!value || /^-+$/.test(value)) return null;
    const time = value.match(/^([0-2]\d:[0-5]\d)(\*)?/);
    const scheduled = value.match(/\s(\d\d:\d\d)$/);
    const status = /Cancelled/i.test(value) ? "Cancelled" : text(cell.find("span").first());
    const hours = status.match(/^(\d+):(\d\d)\s*Hrs/i);
    const minutes = status.match(/^(\d+)\s*Min/i);
    return {
        scheduled: scheduled?.[1] ?? null,
        time: time?.[1] ?? null,
        estimated: time ? Boolean(time[2]) : null,
        delayMinutes: /^On Time$/i.test(status) ? 0 : hours ? Number(hours[1])*60+Number(hours[2])
            : minutes ? Number(minutes[1]) : null,
        status: status || (time ? null : value)
    };
}

function parse(html, stationCode, to, hours) {
    const $ = load(html);
    const header = $("th,h4").filter((_,el)=>/^(?:\d+ Trains? departing from\/arriving at|No Trains? at given Station) /i.test(text($(el)))).first();
    const summary = text(header);
    const match = summary.match(/^(\d+|No) Trains? (?:departing from\/arriving at|at given Station) ([A-Z0-9]+)\s*-\s*(.+?) in next ([248]) Hrs?\.?(?: going to ([A-Z0-9]+))?$/i);
    if (!match || match[2] !== stationCode || Number(match[4]) !== hours || (match[5] ?? null) !== to) throw invalid();
    const trains = [];
    const count = match[1] === "No" ? 0 : Number(match[1]);
    const rows = header.closest("table").children("tbody,thead").children("tr");
    for (const row of rows) {
        const cells = $(row).children("td");
        if (!/^\d+$/.test(text(cells.eq(0)))) continue;
        const info = cells.eq(1);
        const trainNo = text(info.find("b").first());
        if (!/^\d{5}$/.test(trainNo) || cells.length < 5) throw invalid();
        const description = info.find("font").first().clone();
        description.find("br").replaceWith(" | ");
        const [route,classes] = text(description).split(/\s*\|\s*/);
        const service = route.match(/^\(([\w]+)\s*-\s*([\w]+)\)\s*(.*)$/);
        const platform = text(cells.eq(4).find("b").first()).match(/^(\d+[A-Z]?)(\*)?$/i);
        trains.push({
            trainNo, trainName:text(info.find("b").eq(1)) || null,
            journeyDate:info.find("[onclick*='onTrainStatus']").attr("onclick")?.match(/\d{1,2}-[A-Za-z]{3}-\d{4}/)?.[0] ?? null,
            source:service?.[1] ?? null, destination:service?.[2] ?? null,
            trainType:service?.[3] || null, classes:classes || null,
            arrival:timing(cells.eq(2)), departure:timing(cells.eq(3)),
            platformNumber:platform?.[1] ?? null, platformEstimated:platform ? Boolean(platform[2]) : null
        });
    }
    if (trains.length !== count) throw invalid();
    return {success:true,data:{stationCode,stationName:match[3],to,hours,summary,count,trains}};
}

async function liveStation(stationCode,to,hours,signal) {
    const html = await form({opt:"LiveStation",subOpt:"show"},
        {lan:"en",jFromStationInput:stationCode,jToStationInput:to ?? "",nHr:String(hours)}, {signal});
    return parse(html,stationCode,to,hours);
}

module.exports = {liveStation,parse};
