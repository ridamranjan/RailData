"use strict";
const { istDate } = require("../../../common/time");

const {ApiError,formatError}=require("../../../common/error");
const adapters=new Map([
    ["NTES",require("../../../common/provider/NTES/live").lookup],
    ["RailYatri",require("../../../common/provider/RailYatri/live").lookup],
    ["WhereIsMyTrain",require("../../../common/provider/WhereIsMyTrain/live").lookup],
    ["RailTribe",require("../../../common/provider/RailTribe/live").lookup]
]);
const providers=[...adapters.keys()];
const clock=t=>typeof t==="string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : null;
const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3));

function normalize(run,provider,trainNo,journeyDate) {
    const route=run.route.map((s,index)=>{
        const station={stationCode:s.stationCode,stationName:s.stationName || null,
            isHalt:!s.pass,position:run.current<0?"upcoming":index<run.current?"passed":index===run.current?"current":"upcoming",
            distanceKm:Number.isFinite(s.distanceKm)?s.distanceKm:null,
            platformNumber:s.platformNumber && s.platformNumber!=="0" ? String(s.platformNumber) : null};
        for (const event of ["Arrival","Departure"]) {
            const scheduled=station["scheduled"+event]=clock(s["scheduled"+event]);
            const actual=station["actual"+event]=clock(s["actual"+event]);
            const estimate=station["estimated"+event]=actual?null:clock(s["estimated"+event]);
            const time=actual || estimate;
            const delta=scheduled && time ? minutes(time)-minutes(scheduled) : null;
            station[event.toLowerCase()+"Delay"]=delta===null ? null : delta-1440*Math.round(delta/1440);
        }
        return station;
    });
    const currentStation=route[run.current] ?? null;
    const nextStop=["completed","cancelled"].includes(run.status)?null:
        route.slice(run.status==="not_started"?0:run.current+1).find(s=>s.isHalt) ?? null;
    return {success:true,data:{trainNo,trainName:run.trainName,journeyDate,provider,status:run.status,
        message:run.message || null,updatedAt:run.updatedAt || null,currentStation,nextStop,
        totalStations:route.length,intermediateCount:route.filter(s=>!s.isHalt).length,route}};
}

async function request(trainNo,{date,databaseFile,provider="NTES",signal,providerLog=[],now=Date.now(),sources=adapters}={}) {
    if (!/^\d{5}$/.test(trainNo) || trainNo==="00000") throw new ApiError("INVALID_TRAIN_NUMBER");
    const today=istDate(now);
    const dated=date!==undefined;
    date ??= today;
    const days=(Date.parse(today)-Date.parse(date))/86400000;
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isInteger(days) || days<0 || days>4 ||
        new Date(date).toISOString().slice(0,10)!==date) throw new ApiError("INVALID_DATE");
    const chosen=[...providers,"Sequential"].find(p=>p.toLowerCase()===provider.toLowerCase());
    if (!chosen) throw new ApiError("BAD_REQUEST");
    if (chosen==="WhereIsMyTrain" && dated) throw new ApiError("INVALID_DATE");
    let failure;
    for (const name of chosen==="Sequential"?providers.filter(p=>!dated || p!=="WhereIsMyTrain"):[chosen]) {
        signal?.throwIfAborted();
        const entry={provider:name,source:"live",status:200};
        providerLog.push(entry);
        const start=performance.now();
        try {
            const run=await sources.get(name)(trainNo,date,{signal,days});
            if (name==="NTES") return require("./timeline")(run,trainNo,date,databaseFile);
            return normalize(run,name,trainNo,name==="WhereIsMyTrain"?null:date);
        } catch (error) {
            signal?.throwIfAborted();
            entry.status=formatError(error).status;
            if (entry.status===500) {
                entry.status=503;
                failure=new ApiError("SERVICE_UNAVAILABLE");
            } else if (!failure || entry.status!==404) {
                failure=error;
            }
        } finally {
            entry.duration=performance.now()-start;
        }
    }
    throw failure;
}
module.exports=Object.assign(request,{providers,normalize});
