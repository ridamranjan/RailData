"use strict";
const {load}=require("cheerio");
const form=require("./form");
const {ApiError}=require("../../error");

function ntesDate(date) {
    const [year,month,day]=date.split("-");
    return [day,"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(month)-1],year].join("-");
}

function parse(html,trainNo,date) {
    const $=load(html);
    const clean=e=>$(e).text().replace(/\s+/g," ").trim();
    const title=clean($("header b").first());
    if (!html.trim() || !title.startsWith(trainNo+" -") || !clean("header").includes("Start Date : "+ntesDate(date)))
        throw new ApiError("NOT_FOUND");
    const message=clean($("header .panel"));
    const route=[];
    let current=-1;
    $(".stopRow,.nonStopRow").each((_,e)=>{
        const row=$(e), pass=row.hasClass("nonStopRow");
        const text=clean(e);
        const columns=row.children("div");
        const right=columns.last().children("div");
        const labels=right.first().find("b").toArray().map(clean);
        const pair=pass ? labels[0]?.match(/^(.*?)\s*-\s*([A-Z0-9]+)$/) : null;
        const stationCode=pass ? pair?.[2] : labels[1]?.split(/\s/)[0];
        if (!stationCode) return;
        const stop={stationCode,stationName:(pass ? pair[1] : labels[0]) || null,pass,
            distanceKm:Number(text.match(/(\d+)\s*KMs/i)?.[1] ?? (route.length?NaN:0)),
            platformNumber:text.match(/\bPF\s+(\d+)/)?.[1]};
        if (row.hasClass("currentStation")) current=route.length;
        if (!pass) {
            for (const [key,col] of [["Arrival",columns.first()],["Departure",right.last()]]) {
                const times=clean(col).match(/\d\d:\d\d\s+\d{1,2}-[A-Za-z]{3}\*?/g) || [];
                stop["scheduled"+key]=times[0]?.slice(0,5);
                stop[key.toLowerCase()]={scheduled:times[0]?.replace("*","") ?? null,actual:times[1]?.replace("*","") ?? null};
                if (times[1]) stop[(times[1].endsWith("*")?"estimated":"actual")+key]=times[1].slice(0,5);
            }
        }
        route.push(stop);
    });
    if (!route.length) throw new ApiError("SERVICE_UNAVAILABLE");
    const reported=message.match(/(?:departed from|arrived at|crossed|passed)\s+[^()]*\(([A-Z0-9]+)\)/i)?.[1];
    if (reported && route[current]?.stationCode!==reported) {
        const exact=route.findIndex(s=>s.stationCode===reported);
        if (exact>=0) current=exact;
    } else if (current<0) current=route.findIndex(s=>message.includes("("+s.stationCode+")"));
    const completed=!!route.at(-1).actualArrival;
    return {trainName:title.slice(7).trim(),message,current:completed?route.length-1:current,
        status:/cancelled/i.test(message)?"cancelled":completed?"completed":current>=0?"running":"not_started",
        updatedAt:clean("body").match(/Updated on (\d\d?-\w{3}-\d{4} \d\d:\d\d)/)?.[1] || null,route};
}

function parseSpot(html,trainNo,date) {
    const $=load(html);
    const pane=$("#train"+ntesDate(date).toLowerCase());
    if (!pane.length || !$("h3").toArray().some(e=>$(e).text().trim().startsWith(trainNo+" "))) return {};
    const updatedAt=pane.find("h4").filter((_,e)=>/Last Updates? On/i.test($(e).text()))
        .next().first().text().trim().match(/\d{1,2}-[A-Za-z]{3}-\d{4} \d\d:\d\d/)?.[0];
    // Each halt repeats the formation. Use the first published list for this journey.
    const list=pane.find(".modal-content").filter((_,e)=>{
        const title=$(e).find("h4").first().text().replace(/\s+/g," ").trim();
        return title.startsWith("Coach Position : "+trainNo+" ") && $(e).find("td > div").length;
    }).first();
    const coachPosition=[];
    for (const cell of list.find("td > div")) {
        const [coachClass,number,position]=$(cell).children("div").toArray().map(e=>$(e).text().trim());
        if (!coachClass || !number || !/^\d+$/.test(position)) continue;
        coachPosition.push({type:["EV","EA"].includes(coachClass)?number:coachClass,
            number,position,coachClass});
    }
    return {updatedAt,coachPosition};
}

async function lookupSpot(trainNo,{date,signal,requireCoaches=true}) {
    const jDate=ntesDate(date);
    const html=await form({opt:"TrainRunning",subOpt:"FindRunningInstance",refDate:jDate},
        {trainNo,lan:"en",jDate,appLang:"en"},{signal,timeoutMs:10000});
    const details=parseSpot(html,trainNo,date);
    if (requireCoaches && !details.coachPosition?.length) throw new ApiError("NOT_FOUND");
    return {date,...details};
}

async function lookup(trainNo,date,{signal}) {
    const jDate=ntesDate(date);
    const fields={trainNo,lan:"en"};
    const [html,details]=await Promise.all([
        form({opt:"TrainRunning",subOpt:"fullR",trainNo,jDate},fields,{signal}),
        lookupSpot(trainNo,{date,signal,requireCoaches:false}).catch(()=>null)
    ]);
    signal?.throwIfAborted();
    const run=parse(html,trainNo,date);
    if (details) {
        run.updatedAt=details.updatedAt ?? run.updatedAt;
        run.coachPosition=details.coachPosition;
    }
    return run;
}
module.exports={lookup,lookupSpot,parse,parseSpot,ntesDate};
