"use strict";

const {ApiError} = require("../../../common/error");
const db = require("../../../common/trains/database");
const providers = [...require("../../../common/provider").keys()];
const days = ["MON","TUE","WED","THU","FRI","SAT","SUN"];

function providerKey(provider,stored=false) {
    if (provider==null || (!stored && provider.toLowerCase()==="seqential")) return undefined;
    const key=providers.find(name=>name.toLowerCase()===provider.toLowerCase());
    if (!key) throw new ApiError("BAD_REQUEST");
    return key;
}

function project(match,key,extended=false) {
    const rows=key ? [match.schedules.get(key)].filter(Boolean) :
        [...match.schedules.values()].sort((a,b)=>b.schedule_fetched_at.localeCompare(a.schedule_fetched_at));
    if (!key && match.consensus) rows.unshift(match.consensus);
    const field=name=>rows.find(row=>row[name]!=null)?.[name] ?? null;
    const mask=field("running_days");
    const train={
        trainNo:match.trainNo,
        trainName:match.aliases.get(key) ?? match.aliases.get("IndianRailways") ?? match.aliases.values().next().value,
        daysOfRun:days.filter((_,i)=>mask?.[i]==="1").join(", ") || null,
        trainType:field("train_type")
    };
    if (!extended) return train;
    if (mask==="1111111") train.daysOfRun="DAILY";
    return {...train,sourceDeparture:field("source_departure"),travelMinutes:field("travel_minutes"),
        scheduleFetchedAt:field("schedule_fetched_at")};
}

function lookup(number,{provider,databaseFile}={},stored=false) {
    const key=providerKey(provider,stored);
    if (typeof number!=="string" || !/^\d{5}$/.test(number) || number==="00000")
        throw new ApiError("INVALID_TRAIN_NUMBER");
    const [match]=db.directoryRows(number,databaseFile,1,true);
    if (!match || (key && !match.aliases.has(key))) throw new ApiError("TRAIN_NOT_FOUND");
    return {success:true,data:{query:number,count:1,trains:[project(match,key)]}};
}

module.exports=async (number,options)=>lookup(number,options);
module.exports.readStored=(number,options)=>lookup(number,options,true);
module.exports.providers=providers;
module.exports.providerKey=providerKey;
module.exports.project=project;
