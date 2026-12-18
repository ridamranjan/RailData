"use strict";

const { ApiError } = require("../error");
const { istDate } = require("../time");

const classes = "1A EC EA 2A 3A 3E CC FC SL 2S VS CH SH VC EV".split(" ");
const quotas = "GN TQ LD DF FT SS PT YU DP HP PH".split(" ");

function journey(trainNo, origin, destination, params = new URLSearchParams()) {
    if (!/^\d{5}$/.test(trainNo) || trainNo === "00000") throw new ApiError("INVALID_TRAIN_NUMBER");
    for (const key of params.keys()) {
        if (!["date", "class", "quota"].includes(key) || params.getAll(key).length !== 1)
            throw new ApiError("BAD_REQUEST");
    }
    const from = origin.toUpperCase(),
        to = destination.toUpperCase();
    if (![origin, destination].every(c => /^[a-z][a-z0-9]{0,4}$/i.test(c)))
        throw new ApiError("INVALID_STATION_CODE");
    const travelClass = params.get("class")?.toUpperCase();
    const quota = (params.get("quota") ?? "GN").toUpperCase();
    if (!travelClass) throw new ApiError("MISSING_PARAMETER");
    if (from === to || !classes.includes(travelClass) || !quotas.includes(quota))
        throw new ApiError("BAD_REQUEST");
    const min = istDate(),
        date = params.get("date") ?? min;
    if (
        !/^\d{4}-\d\d-\d\d$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date ||
        date < min
    )
        throw new ApiError("INVALID_DATE");
    return { trainNo, from, to, date, class: travelClass, quota };
}

module.exports = { journey, classes, quotas };
