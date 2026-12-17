"use strict";
const {load}=require("cheerio");
const fetchData=require("../../fetch");
const {ApiError}=require("../../error");

function parse(html,trainNo) {
    const $=load(html);
    const trip=$('script[type="application/ld+json"]').toArray()
        .map(e=>{try {return JSON.parse($(e).text());} catch {return null;}}).find(t=>t?.["@type"]==="TrainTrip" && String(t.trainNumber)===trainNo);
    if (!trip) throw new ApiError("NOT_FOUND");
    const label=$("div").filter((_,e)=>!$(e).children().length && $(e).text().trim()==="Quick Select Coach:").first();
    const sequence=label.parent().find("[tabindex]").toArray().map(e=>$(e).text().trim()).filter(Boolean);
    if (!sequence.length) throw new ApiError("NOT_FOUND");
    return {trainName:trip.name,from:trip.departureStation?.name,to:trip.arrivalStation?.name,
        coachCount:sequence.length,sequence};
}
async function lookup(trainNo,{signal}) {
    try {
        const html=await fetchData("https://trainmate.in/train-coach/"+trainNo,
            {responseType:"text",signal});
        return parse(html,trainNo);
    } catch (error) {
        if (error.status!==404 && error.code!=="NOT_FOUND") throw error;
    }

    // TrainMate's finder covers trains without a published coach page.
    const result=await fetchData("https://api.trainmate.in/api/lookup/trains/"+trainNo,
        {responseType:"json",signal});
    const train=result?.train ?? result;
    const coaches=train?.rakeCoaches;
    if (String(train?.number)!==trainNo || train.isVerifiedRake!==true ||
        !Array.isArray(coaches) || !coaches.length) throw new ApiError("NOT_FOUND");
    if (!coaches.every(code=>typeof code==="string" && code.trim())) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    return {trainName:train.name,from:train.fromName,to:train.toName,
        coachCount:coaches.length,sequence:coaches.map(code=>code.trim())};
}
module.exports={parse,lookup};
