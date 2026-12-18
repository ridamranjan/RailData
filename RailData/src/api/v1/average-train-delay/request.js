"use strict";

const { journeys } = require("../../../common/trains/history");
const {ApiError} = require("../../../common/error");

function mean() {
    let total=0, count=0;
    return {
        add(minutes) {
            if (!Number.isFinite(minutes)) return;
            total+=minutes;
            count++;
        },
        result() {
            return {averageMinutes:count ? Number((total/count).toFixed(2)) : null, observations:count};
        }
    };
}

module.exports = function averageDelay(trainNo,{databaseFile}={}) {
    if (!/^\d{5}$/.test(trainNo) || trainNo==="00000") throw new ApiError("INVALID_TRAIN_NUMBER");
    const arrival=mean(), departure=mean(), destination=mean();
    const stops=new Map();
    let journeyCount=0, trainName=null, firstDate, lastDate;
    for (const run of journeys(trainNo,databaseFile)) {
        journeyCount++;
        trainName ||= run.trainName || null;
        firstDate=run.journeyDate;
        lastDate ??= run.journeyDate;
        destination.add(run.stations.at(-1).arrivalDelay);
        for (const stop of run.stations) {
            const {stationCode,stationName,arrivalDelay,departureDelay}=stop;
            if (!stops.has(stationCode)) stops.set(stationCode,{
                stationCode,stationName:stationName ?? null,arrival:mean(),departure:mean()
            });
            const station=stops.get(stationCode);
            station.arrival.add(arrivalDelay);
            station.departure.add(departureDelay);
            arrival.add(arrivalDelay);
            departure.add(departureDelay);
        }
    }
    if (!journeyCount) throw new ApiError("NOT_FOUND");
    const stations=Array.from(stops.values(),s=>({
        stationCode:s.stationCode,stationName:s.stationName,
        arrival:s.arrival.result(),departure:s.departure.result()
    }));
    return {success:true,data:{trainNo,trainName,journeyCount,firstDate,lastDate,
        arrival:arrival.result(),departure:departure.result(),destination:destination.result(),stations}};
};
