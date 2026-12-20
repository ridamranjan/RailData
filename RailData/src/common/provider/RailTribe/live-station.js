"use strict";

const { load } = require("cheerio");
const fetchData = require("../../fetch");
const { ApiError } = require("../../error");
const { istDate, istInstant } = require("../../time");

const clock = text => {
    const match = text.match(/\b(\d{1,2}):(\d{2}) (AM|PM)\b/i);
    if (!match) return null;
    const hour = Number(match[1]) % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0);
    return String(hour).padStart(2, "0") + ":" + match[2];
};

function parse(html, stationCode, day, now) {
    const $ = load(html);
    const heading = $("h1").first().text().trim();
    const stationName = heading.split(" (" + stationCode + ")")[0];
    if (stationName === heading) throw new ApiError("SERVICE_UNAVAILABLE");
    const trains = [];
    for (const row of $(".lv-row").toArray()) {
        const item = $(row);
        const trainNo = item.find(".lv-no").text().trim();
        if (!/^\d{5}$/.test(trainNo)) continue;
        const events = {};
        for (const element of item.find(".lv-time > span").toArray()) {
            const cell = $(element);
            const kind = { Arr: "arrival", Dep: "departure" }[cell.find("small").first().text().trim()];
            const scheduled = clock(cell.find("b").first().text());
            if (!kind || !scheduled) continue;
            const relative = cell.find("em").first().text().trim();
            const date = relative === "Yesterday" ? istDate(istInstant(day), -1)
                : relative === "Tomorrow" ? istDate(istInstant(day), 1) : day;
            const prediction = cell.find(".lv-exp").first();
            const time = clock(prediction.text());
            const note = prediction.attr("title") ?? "";
            const minutes = note.match(/(\d+) min (late|early)/i);
            const delayMinutes = minutes ? Number(minutes[1]) * (minutes[2] === "early" ? -1 : 1) : null;
            const scheduledAt = istInstant(date, scheduled);
            const predictedAt = time ? istInstant(date, time) : scheduledAt;
            const at = time && delayMinutes !== null ? scheduledAt + delayMinutes * 60000
                : predictedAt - Math.round((predictedAt - scheduledAt) / 86400000) * 86400000;
            if (at >= now && at <= now + 8 * 3600000) {
                events[kind] = { scheduled, time, estimated: time ? true : null, delayMinutes, at };
            }
        }
        if (!events.arrival && !events.departure) continue;
        const journeyDate = /[?&]date=(\d{4}-\d\d-\d\d)/.exec(item.find(".lv-train a").attr("href") ?? "")?.[1] ?? null;
        const platform = item.attr("data-pf");
        trains.push({
            trainNo, trainName: item.find(".lv-train b").first().text().trim(), journeyDate,
            platformNumber: /^[1-9]\d*[A-Z]?$/.test(platform) ? platform : null,
            platformEstimated: null, arrival: events.arrival ?? null, departure: events.departure ?? null,
        });
    }
    return { stationName, trains };
}

async function liveStation(stationCode, to) {
    if (to) throw new ApiError("SERVICE_UNAVAILABLE");
    const now = Date.now();
    const today = istDate(now);
    const tomorrow = istDate(now, 1);
    const days = [[today, "today"]];
    if (istDate(now + 8 * 3600000) !== today) days.push([tomorrow, "tomorrow"]);
    const boards = await Promise.all(days.map(async ([date, day]) => {
        const url = "https://railtribe.in/live/station/" + stationCode.toLowerCase() + "?day=" + day;
        return parse(await fetchData(url, { timeoutMs: 8000, responseType: "text" }), stationCode, date, now);
    }));
    const trains = boards.flatMap(board => board.trains);
    return {
        success: true,
        data: { provider: "RailTribe", stationCode, stationName: boards[0].stationName, to, hours: 8,
            count: trains.length, trains },
    };
}

module.exports = { liveStation, parse };
