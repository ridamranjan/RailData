"use strict";

const {load} = require("cheerio");
const fetchData = require("../../fetch");
const {ApiError} = require("../../error");

function parse(html,trainNo,date) {
    const $=load(html);
    const text=selection=>selection.text().replace(/\s+/g," ").trim();
    const heading=text($("h4").filter((_,node)=>/^Live Running Status:/i.test($(node).text())).first());
    const match=heading.match(/^Live Running Status:\s*(\d{5})\s+(.+)$/i);
    const rows=$(".track_tbl tbody tr");
    const [,month,day]=date.split("-");
    const monthName="Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(month)-1];
    const sourceDate=text(rows.first().children("td").eq(2));
    if (match?.[1]!==trainNo || !rows.length || !sourceDate.endsWith(day+"-"+monthName))
        throw new ApiError("NOT_FOUND");
    const route=[];
    let current=-1;
    for (const node of rows.toArray()) {
        const row=$(node);
        const cells=row.children("td");
        const station=cells.eq(1);
        const stationCode=text(station.find("small").first()).match(/^\(([A-Z0-9]+)\)$/)?.[1];
        if (!stationCode) continue;
        const name=station.children("span").first().clone();
        name.find("small").remove();
        const pass=row.hasClass("intermediate-row");
        const crossed=row.find(".ind-crossed").length>0;
        if (row.find("#current-train-location,.ind-current").length) current=route.length;
        const stop={stationCode,stationName:text(name),pass,
            distanceKm:Number(text(station).match(/(\d+)\s*kms\b/i)?.[1]),
            platformNumber:text(station).match(/Platform\s*#\s*(\w+)/i)?.[1]};
        for (const [i,event] of ["Arrival","Departure"].entries()) {
            const cell=cells.eq(i+3);
            stop["scheduled"+event]=text(cell.find("del")) || text(cell.children("span").first());
            const actual=crossed || (current===route.length && /arrived/i.test(text(cell)));
            stop[(actual?"actual":"estimated")+event]=text(cell.find("b").first());
        }
        route.push(stop);
    }
    if (!route.length) throw new ApiError("NOT_FOUND");
    const summary=$("#response + .card");
    const message=text(summary.find(".card-body > div").first());
    const atDestination=current===route.length-1 && !route[current].pass;
    const status=/cancelled/i.test(message)?"cancelled":atDestination || /reached|completed/i.test(message)?"completed":
        /not started|yet to start|scheduled to depart/i.test(message)?"not_started":current>=0?"running":"unknown";
    if (status==="not_started") current=-1;
    if (status==="completed" && current<0) current=route.length-1;
    return {trainName:match[2],route,current,status,message,updatedAt:text(summary.find("div").filter(
        (_,node)=>/^Last Updated:$/i.test(text($(node).children("span").first()))).first().children("strong"))};
}

async function lookup(trainNo,date,{signal,days}={}) {
    if (days>1) throw new ApiError("NOT_FOUND");
    const url="https://www.railrestro.one/live-train-running-status/"+trainNo+(days===1?"?day=yesterday":"");
    return parse(await fetchData(url,{signal,responseType:"text"}),trainNo,date);
}

module.exports={lookup,parse};
