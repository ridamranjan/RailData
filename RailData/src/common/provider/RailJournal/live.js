"use strict";

const map = require("./map");
const {ApiError} = require("../../error");

function parse(snapshot,trainNo,date) {
    const station=stationCode=>stationCode?{stationCode,haltUnknown:true}:null;
    const {data}=map.parse(snapshot,station,()=>null);
    const journey=data.trains.find(train=>train.trainNo===trainNo &&
        train.journeyDate.split("-").reverse().join("-")===date);
    if (!journey?.currentStation) throw new ApiError("NOT_FOUND");
    const route=[journey.currentStation];
    if (journey.upcomingStation && journey.upcomingStation.stationCode!==journey.currentStation.stationCode)
        route.push(journey.upcomingStation);
    return {trainName:journey.trainName,route,current:0,status:"running",
        updatedAt:journey.lastChangedAt,partialRoute:true};
}

async function lookup(trainNo,date,{signal}={}) {
    return parse(await map.lookup({signal}),trainNo,date);
}

module.exports={lookup,parse};
