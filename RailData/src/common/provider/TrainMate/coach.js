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
    return parse(await fetchData("https://trainmate.in/train-coach/"+trainNo,
        {responseType:"text",signal}),trainNo);
}
module.exports={parse,lookup};
