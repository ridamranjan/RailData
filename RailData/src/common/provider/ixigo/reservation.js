"use strict";
const {load}=require("cheerio");
const fetchData=require("../../fetch");
const {ApiError}=require("../../error");

async function read(query,{signal,timeoutMs=15000}={},error) {
    if (query.quota!=="GN") throw new ApiError(error);
    const html=await fetchData("https://www.ixigo.com/trains/"+query.trainNo+"/seat-availability",
        {responseType:"text",signal,timeoutMs});
    let page;
    try { page=JSON.parse(load(html)("#dataBE").val()); }
    catch { throw new ApiError("SERVICE_UNAVAILABLE"); }
    if (String(page?.info?.code)!==query.trainNo || page.quota!=="GN") throw new ApiError("SERVICE_UNAVAILABLE");
    if (page.orgnCode!==query.from || page.dstnCode!==query.to ||
        page.info.origin?.code!==query.from || page.info.destination?.code!==query.to) throw new ApiError(error);
    return page;
}

exports.fare=async function fare(query,options) {
    const page=await read(query,options,"FARE_UNAVAILABLE");
    const totalFare=page.fares?.[query.class]?.normalFare;
    if (!Number.isFinite(totalFare) || totalFare<=0) throw new ApiError("FARE_UNAVAILABLE");
    const distance=page.info.totalDistanceInKm;
    return {success:true,data:{...query,date:null,provider:"ixigo",fareType:"normal",
        trainName:page.info.localCommonName,distanceKm:Number.isFinite(distance)?distance:null,
        currency:"INR",totalFare,breakdown:{}}};
};

exports.availability=async function availability(query,options) {
    const page=await read(query,options,"AVAILABILITY_UNAVAILABLE");
    if (!page.availability || typeof page.availability!=="object") throw new ApiError("SERVICE_UNAVAILABLE");
    const availability=[];
    let found=false;
    for (const [key,classes] of Object.entries(page.availability)) {
        const row=classes?.[query.class+"|GN"];
        if (!row) continue;
        found=true;
        const date=key.replace(/^(\d\d)(\d\d)(\d{4})$/,"$3-$2-$1");
        if (date===key || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date ||
            typeof row.a!=="string" || !row.a.trim()) throw new ApiError("SERVICE_UNAVAILABLE");
        if (date>=query.date) availability.push({date,status:row.a.trim(),
            predictionPercentage:row.p});
    }
    if (!found) throw new ApiError("AVAILABILITY_UNAVAILABLE");
    availability.sort((a,b)=>a.date.localeCompare(b.date));
    return {success:true,data:{...query,provider:"ixigo",trainName:page.info.localCommonName,count:availability.length,availability}};
};
