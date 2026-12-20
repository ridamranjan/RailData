"use strict";
const { istDate } = require("../../../common/time");

const {ApiError,formatError}=require("../../../common/error");
const adapters=new Map([
    ...require("../../../common/ntes-enabled") ? [["NTES",require("../../../common/provider/NTES/live").lookup]] : [],
    ["RailYatri",require("../../../common/provider/RailYatri/live").lookup],
    ["WhereIsMyTrain",require("../../../common/provider/WhereIsMyTrain/live").lookup],
    ["RailTribe",require("../../../common/provider/RailTribe/live").lookup],
    ["RedBus",require("../../../common/provider/redBus/live").lookup],
    ["eRail",require("../../../common/provider/eRail/live").lookup],
    ["RailRestro",require("../../../common/provider/RailRestro/live").lookup],
    ["RailJournal",require("../../../common/provider/RailJournal/live").lookup]
]);
const providers=[...adapters.keys()];
const defaultProvider=providers.includes("NTES")?"NTES":"Sequential";
const clock=t=>typeof t==="string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : null;
const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3));

function includeIntermediate(run, reference, useReferenceLocation = false) {
    const positions = Map.groupBy(reference.route.map((station,index)=>({station,index})), row=>row.station.stationCode);
    const route=[];
    let current=-1;
    for (const [index,station] of run.route.entries()) {
        if (index===run.current) current=route.length;
        route.push(station);
        const next=run.route[index+1];
        const start=positions.get(station.stationCode);
        const end=positions.get(next?.stationCode);
        if (start?.length!==1 || end?.length!==1 || start[0].index>=end[0].index) continue;
        const between=reference.route.slice(start[0].index+1,end[0].index);
        if (between.some(stop=>!stop.pass)) continue;
        for (const [offset,{stationCode,stationName}] of between.entries()) {
            if (useReferenceLocation && index===run.current && run.status==="running" && reference.status==="running" &&
                start[0].index+1+offset===reference.current) current=route.length;
            route.push({stationCode,stationName,pass:true});
        }
    }
    return {...run,route,current};
}

function groupRoute(route) {
    const groups=[];
    for (const station of route) {
        if (station.isHalt!==false || !groups.length) groups.push({...station,Intermediate:[]});
        else groups.at(-1).Intermediate.push(station);
    }
    return groups;
}

function normalize(run,provider,trainNo,journeyDate) {
    const route=run.route.map((s,index)=>{
        const station={stationCode:s.stationCode,stationName:s.stationName || null,
            isHalt:s.haltUnknown?null:!s.pass,position:run.current<0?"upcoming":index<run.current?"passed":index===run.current?"current":"upcoming",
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
        totalStations:route.length,intermediateCount:route.filter(s=>s.isHalt===false).length,
        ...(run.partialRoute?{partialRoute:true}:{}),route,groupedRoute:groupRoute(route)}};
}

async function consensus(names, sources, trainNo, date, options, providerLog) {
    const results=await Promise.all(names.map(async name=>{
        const entry={provider:name,source:"live",status:200};
        providerLog.push(entry);
        const start=performance.now();
        try {
            return {provider:name,run:await sources.get(name)(trainNo,date,options)};
        } catch (error) {
            entry.status=formatError(error).status;
            if (entry.status===500) entry.status=503;
            return null;
        } finally {
            entry.duration=performance.now()-start;
        }
    }));
    options.signal?.throwIfAborted();
    const reports=results.filter(Boolean);
    if (!reports.length) throw new ApiError(providerLog.every(entry=>entry.status===404)?"NOT_FOUND":"SERVICE_UNAVAILABLE");
    const groups=Map.groupBy(reports,({run})=>JSON.stringify([run.status,run.route[run.current]?.stationCode]));
    const ranked=[...groups.values()].sort((a,b)=>b.length-a.length);
    const agreement=ranked[0];
    const [base,...supporting]=agreement.sort((a,b)=>b.run.route.length-a.run.route.length);
    const merged=supporting.reduce((run,report)=>includeIntermediate(run,report.run),base.run);
    const result=normalize(merged,"Consensus",trainNo,date);
    result.data.locationAgreement={
        selectedProvider:base.provider,
        agreeingProviders:agreement.map(report=>report.provider),
        reports:reports.map(({provider,run})=>({provider,status:run.status,
            stationCode:run.route[run.current]?.stationCode ?? null})),
        confirmed:agreement.length>1 && agreement.length>(ranked[1]?.length ?? 0) &&
            Boolean(result.data.currentStation)
    };
    return result;
}

async function request(trainNo,{date,databaseFile,provider=defaultProvider,signal,providerLog=[],now=Date.now(),sources=adapters}={}) {
    if (!/^\d{5}$/.test(trainNo) || trainNo==="00000") throw new ApiError("INVALID_TRAIN_NUMBER");
    const today=istDate(now);
    const dated=date!==undefined;
    date ??= today;
    const days=(Date.parse(today)-Date.parse(date))/86400000;
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isInteger(days) || days<0 || days>4 ||
        new Date(date).toISOString().slice(0,10)!==date) throw new ApiError("INVALID_DATE");
    const chosen=[...providers,"Sequential","Consensus"].find(p=>p.toLowerCase()===provider.toLowerCase());
    if (!chosen) throw new ApiError("BAD_REQUEST");
    if (chosen==="WhereIsMyTrain" && dated) throw new ApiError("INVALID_DATE");
    if (chosen==="Consensus") {
        const names=providers.filter(name=>name!=="WhereIsMyTrain" && sources.has(name));
        return consensus(names,sources,trainNo,date,{signal,days},providerLog);
    }
    let failure;
    for (const name of chosen==="Sequential"?providers.filter(p=>!dated || p!=="WhereIsMyTrain"):[chosen]) {
        signal?.throwIfAborted();
        const entry={provider:name,source:"live",status:200};
        providerLog.push(entry);
        const start=performance.now();
        try {
            let run=await sources.get(name)(trainNo,date,{signal,days});
            if (name==="NTES") {
                const result=require("./timeline")(run,trainNo,date,databaseFile);
                return {...result,data:{...normalize(run,name,trainNo,date).data,...result.data}};
            }
            if (name==="RailTribe" && sources.has("RailYatri") && !providerLog.some(item=>item.provider==="RailYatri")) {
                const timeout=AbortSignal.timeout(2500);
                const supplementalSignal=signal?AbortSignal.any([signal,timeout]):timeout;
                const reference=await sources.get("RailYatri")(trainNo,date,{signal:supplementalSignal,days})
                    .catch(()=>null);
                signal?.throwIfAborted();
                if (reference) run=includeIntermediate(run,reference,true);
            }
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
module.exports=Object.assign(request,{providers,defaultProvider,normalize});
