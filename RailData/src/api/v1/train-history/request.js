"use strict";
const { istDate } = require("../../../common/time");
const {ApiError} = require("../../../common/error");
const {lookup} = require("../../../common/provider/RailYatri/history");
const { getOrLoadJourney } = require("../../../common/trains/history");
const day = 86400000;
const iso = time=>new Date(time).toISOString().slice(0,10);

module.exports = async function history(trainNo,{date,databaseFile,now=Date.now(),signal,fetchRun=lookup}={}) {
    if (!/^\d{5}$/.test(trainNo) || trainNo==="00000") throw new ApiError("INVALID_TRAIN_NUMBER");
    const today = Date.parse(istDate(now));
    date ??= iso(today-2*day);
    const start = Date.parse(date);
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(start) || iso(start)!==date || start>today)
        throw new ApiError("INVALID_DATE");
    const days = (today-start)/day;
    const data = await getOrLoadJourney(trainNo, date, () => {
        if (days > 4) throw new ApiError("NOT_FOUND");
        return fetchRun(trainNo, date, days, signal);
    }, databaseFile);
    return { success: true, data };
};
