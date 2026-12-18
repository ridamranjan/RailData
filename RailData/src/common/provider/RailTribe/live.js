"use strict";
const { istTimestamp } = require("../../time");
const {load}=require("cheerio");
const fetchData=require("../../fetch");
const {ApiError}=require("../../error");

function time(value) {
    return /^\d{13}$/.test(value) ? istTimestamp(Number(value)).slice(11,16) : null;
}
function parse(html,trainNo,date) {
    const $=load(html);
    const heading=$("h1").first().text().trim();
    if (!heading.startsWith(trainNo+" ") || !$('a[aria-current=page]').toArray().some(e=>
        $(e).attr("href")?.endsWith("?date="+date))) throw new ApiError("NOT_FOUND");
    const route=[];
    let current=-1;
    $(".lt-stop").each((_,e)=>{
        const item=$(e);
        const done=item.hasClass("done");
        if (done || item.hasClass("cur")) current=route.length;
        route.push({stationCode:item.find(".lv-code").first().text().trim(),
            stationName:item.find(".lt-n b").first().text().trim(),
            distanceKm:Number(item.attr("data-km")),platformNumber:item.attr("data-pf"),
            scheduledArrival:time(item.attr("data-sa")),scheduledDeparture:time(item.attr("data-sd")),
            [done?"actualArrival":"estimatedArrival"]:time(item.attr("data-a")),
            [done?"actualDeparture":"estimatedDeparture"]:time(item.attr("data-d"))});
    });
    if (!route.length) throw new ApiError("NOT_FOUND");
    const message=$(".lt-status").first().text().trim();
    return {trainName:heading.slice(6).replace(/ live status$/i,""),route,current,message,
        status:/cancelled/i.test(message)?"cancelled":/arrived/i.test(message) && current===route.length-1?"completed":current<0?"not_started":"running"};
}
async function lookup(trainNo,date,{signal}) {
    const html=await fetchData("https://railtribe.in/live/train/"+trainNo+"?date="+date,{signal,responseType:"text"});
    return parse(html,trainNo,date);
}
module.exports={lookup,parse};
