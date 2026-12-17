"use strict";
const {load}=require("cheerio");
const fetchData=require("../../fetch");
const {ApiError}=require("../../error");

const unavailable=()=>new ApiError("SERVICE_UNAVAILABLE");
const value=field=>Array.isArray(field) ? field[1] : undefined;

// ConfirmTKT embeds the train's full-route class prices in its public seat page.
function parseTrain(html,trainNo) {
    if (typeof html!=="string") throw unavailable();
    const $=load(html);
    const props=$("astro-island[component-url*='TrainSeatAvailabilityWrapper']").first().attr("props");
    let page;
    try { page=JSON.parse(props); } catch { throw unavailable(); }
    if (!page || String(value(page.trainNumber))!==trainNo || !value(page.trainName)) throw unavailable();
    const info=value(page.trainInfo);
    const stops=value(page.schedules);
    return {
        trainName:value(page.trainName),
        from:value(page.sourceCode),to:value(page.destCode),
        distanceKm:value(info?.totalDistanceInKm),
        fares:value(page.fareData),
        stops:Array.isArray(stops)?stops.map(s=>value(value(value(s)?.destination)?.code)): []
    };
}

async function train(query,{signal,timeoutMs=15000}={}) {
    const html=await fetchData("https://www.confirmtkt.com/train-seat-availability/"+query.trainNo,
        {responseType:"text",signal,timeoutMs});
    return parseTrain(html,query.trainNo);
}

async function fare(query,options) {
    if (query.quota!=="GN") throw new ApiError("FARE_UNAVAILABLE");
    const page=await train(query,options);
    if (page.from!==query.from || page.to!==query.to) throw new ApiError("FARE_UNAVAILABLE");
    const price=value(page.fares?.[query.class]);
    const totalFare=value(price?.normalFare);
    if (!Number.isFinite(totalFare) || totalFare<=0) throw new ApiError("FARE_UNAVAILABLE");
    return {success:true,data:{...query,date:null,provider:"ConfirmTKT",fareType:"normal",
        trainName:page.trainName,distanceKm:Number.isFinite(page.distanceKm)?page.distanceKm:null,
        currency:"INR",totalFare,breakdown:{}}};
}

function parseCalendar(raw,query,trainName) {
    if (!raw?.data || typeof raw.data!=="object" || Array.isArray(raw.data)) throw unavailable();
    const availability=[];
    for (const [day,row] of Object.entries(raw.data)) {
        if (!/^\d{2}-\d{2}-\d{4}$/.test(day)) throw unavailable();
        const date=day.split("-").reverse().join("-");
        if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date) throw unavailable();
        if (date<query.date) continue;
        const status=row?.availabilityDisplayName;
        if (typeof status!=="string" || !status.trim()) throw unavailable();
        availability.push({date,status:status.trim(),prediction:row.predictionDisplayName ?? row.prediction,
            predictionPercentage:row.predictionPercentage});
    }
    availability.sort((a,b)=>a.date.localeCompare(b.date));
    return {success:true,data:{...query,provider:"ConfirmTKT",trainName,count:availability.length,availability}};
}

async function availability(query,options={}) {
    if (!["GN","TQ"].includes(query.quota)) throw new ApiError("AVAILABILITY_UNAVAILABLE");
    const loadRoute=async signal=>{
        const {trainName,stops}=await train(query,{...options,signal});
        const start=stops.indexOf(query.from);
        if (start<0 || !stops.includes(query.to,start+1)) throw new ApiError("AVAILABILITY_UNAVAILABLE");
        return {success:true,data:{trainName,stops}};
    };
    const route=options.cache
        ?await options.cache.get("reservation-route","confirmtkt",query,loadRoute,options.signal)
        :await loadRoute(options.signal);
    return calendar(query,options,route.data.trainName);
}

async function calendar(query,options,trainName) {
    const params=new URLSearchParams({trainNumber:query.trainNo,sourceStationCode:query.from,
        destinationStationCode:query.to,trainClass:query.class,quota:query.quota,
        startDate:query.date.split("-").reverse().join("-"),querysource:"ct-web"});
    const loadCalendar=async signal=>{
        const raw=await fetchData("https://cttrainsapi.confirmtkt.com/api/v1/availability/2monthcalendar?"+params,
            {signal,timeoutMs:options.timeoutMs,responseType:"json"});
        return parseCalendar(raw,query,null);
    };
    const result=options.cache
        ?await options.cache.get("availability","confirmtkt",query,loadCalendar,options.signal)
        :await loadCalendar(options.signal);
    return {...result,data:{...result.data,trainName}};
}

module.exports={fare,availability,calendar,parseTrain,parseCalendar};
