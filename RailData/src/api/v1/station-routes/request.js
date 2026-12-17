"use strict";

const {DatabaseSync}=require("node:sqlite");
const {ApiError}=require("../../../common/error");
const consensus=require("../../../common/trains/consensus");
const journeys=require("../../../common/trains/journeys");

module.exports=function stationRoutes(origin,destination,options={}) {
    const filters=journeys.filters(origin,destination,options);
    const {from,to,via,date}=filters;
    const groups=new Map();
    const db=new DatabaseSync(":memory:");
    let totalTrains=0;
    try {
        db.exec("PRAGMA busy_timeout=5000; PRAGMA query_only=ON");
        if (!consensus.attach(db,options.databaseFile)) throw new ApiError("SERVICE_UNAVAILABLE");
        for (const {train,stops} of journeys.indexed(db,filters)) {
            const key=JSON.stringify(stops.map(stop=>stop.stnCode));
            const {trainNo,distanceKm,travelMinutes}=train;
            if (!groups.has(key)) {
                groups.set(key,{
                    stations:stops.map(stop=>({stationCode:stop.stnCode,stationName:stop.stnName})),
                    intermediateStops:stops.length-2,
                    minDistanceKm:distanceKm,maxDistanceKm:distanceKm,
                    minTravelMinutes:travelMinutes,maxTravelMinutes:travelMinutes,
                    trainCount:0,trainNumbers:[]
                });
            }
            const route=groups.get(key);
            route.minDistanceKm=Math.min(route.minDistanceKm,distanceKm);
            route.maxDistanceKm=Math.max(route.maxDistanceKm,distanceKm);
            route.minTravelMinutes=Math.min(route.minTravelMinutes,travelMinutes);
            route.maxTravelMinutes=Math.max(route.maxTravelMinutes,travelMinutes);
            route.trainNumbers.push(trainNo);
            route.trainCount++;
            totalTrains++;
        }
    } finally { db.close(); }
    const routes=[...groups.values()].sort((a,b)=>b.trainCount-a.trainCount ||
        a.minTravelMinutes-b.minTravelMinutes || a.trainNumbers[0].localeCompare(b.trainNumbers[0]));
    return {success:true,data:{from,to,via,date,count:routes.length,totalTrains,routes}};
};
