"use strict";
const {load}=require("cheerio");
const fetchData=require("../../fetch");
const {ApiError}=require("../../error");

function times(text) {
    return Array.from(text.matchAll(/\b(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)\b/gi),m=>
        String(Number(m[1])%12+(m[3].toUpperCase()==="PM"?12:0)).padStart(2,"0")+":"+m[2]);
}

function parse(html,trainNo) {
    const $=load(html);
    $("script,style").remove();
    const clean=e=>$(e).text().replace(/\s+/g," ").trim();
    const title=clean("title").match(/Running Status of (.+?) \((\d{5})\)/i);
    if (title?.[2]!==trainNo) throw new ApiError("NOT_FOUND");
    const route=[];
    let current=-1;
    $("h3").each((_,heading)=>{
        const station=clean(heading).match(/^(.+?)\s*\(([A-Z0-9]+)\)$/);
        if (!station) return;
        const card=$(heading).parents().eq(2);
        const text=clean(card);
        const timing=text.match(/ARRIVAL\s*(.*?)\s*DEPARTURE\s*(.*)/i);
        if (!timing) return;
        const passed=card.hasClass("bg-green-50");
        if (passed) current=route.length;
        const stop={stationCode:station[2],stationName:station[1],platformNumber:text.match(/PF\s*(\d+)/)?.[1]};
        for (const [event,part] of [["Arrival",timing[1]],["Departure",timing[2]]]) {
            const values=times(part);
            stop["scheduled"+event]=values.at(-1);
            if (passed || values.length>1) stop[(passed?"actual":"estimated")+event]=values[0];
        }
        route.push(stop);
    });
    if (route.length<2) throw new ApiError("NOT_FOUND");
    const destination=clean("body").match(/Destination:\s*([A-Z0-9]+)/)?.[1];
    const reachesEnd=destination===route.at(-1).stationCode;
    for (const prefix of ["scheduled","estimated","actual"]) {
        delete route[0][prefix+"Arrival"];
        if (reachesEnd) delete route.at(-1)[prefix+"Departure"];
    }
    return {trainName:title[1],route,current,status:current===route.length-1 && reachesEnd?"completed":current<0 || !reachesEnd?"unknown":"running",
        updatedAt:clean("body").match(/Last Updated:\s*(\d{1,2}:\d\d:\d\d [AP]M)/i)?.[1] || null,
        message:(reachesEnd?"Latest available timeline.":"Partial timeline.")+" Journey date not supplied by whereismytrain.org.in."};
}
async function lookup(trainNo,date,{signal}) {
    return parse(await fetchData("https://whereismytrain.org.in/status/"+trainNo,{signal,responseType:"text"}),trainNo);
}
module.exports={lookup,parse};
