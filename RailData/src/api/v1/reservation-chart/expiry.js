"use strict";
const { istInstant } = require("../../../common/time");
const {read}=require("../../../common/trains/consensus");
const { journeys } = require("../../../common/trains/history");

function instant(start,day,clock) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clock) ||
        !Number.isInteger(+day) || +day<1) return NaN;
    return istInstant(start, clock)+(day-1)*86400000;
}

function schedule(data) {
    try {
        const saved=read(data.trainNo)?.data;
        const info=saved?.trainInfo;
        if (!info || info.from_stn_code!==data.from || info.to_stn_code!==data.to) return null;
        return saved;
    } catch { return null; }
}

function delay(data) {
    try {
        for (const run of journeys(data.trainNo)) {
            if (run.journeyDate!==data.trainStartDate) continue;
            const last=run.stations.at(-1);
            if (last.stationCode===data.to && Number.isFinite(last.arrivalDelay)) return last.arrivalDelay;
        }
    } catch { /* History is optional. */ }
    return 0;
}

function policy(getSchedule=schedule,getDelay=delay) {
    return {
        expiresAt(data) {
            const saved=getSchedule(data);
            const info=saved?.trainInfo;
            const last=saved?.route?.at(-1);
            const end=instant(data.trainStartDate,info?.destination_day??last?.day,info?.to_time??last?.arrival);
            return Number.isFinite(end)?end+getDelay(data)*60000:null;
        },
        refresh(data,query,fetched,now) {
            if (query.chart===1 || data.secondChartAt || now-fetched<300000) return false;
            const stop=getSchedule(data)?.route?.find(s=>s.stnCode===data.chartingStation);
            const departure=instant(data.trainStartDate,stop?.day,stop?.departure);
            return !Number.isFinite(departure) || now>=departure-3600000;
        }
    };
}
module.exports=policy;
