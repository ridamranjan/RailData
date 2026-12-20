"use strict";

const {load} = require("cheerio");
const fetchData = require("../../fetch");
const {ApiError} = require("../../error");

function dateLabel(date) {
    const [year,month,day]=date.split("-");
    return [day,"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(month)-1],year].join("-");
}

function parse(html,trainNo,date) {
    const $=load(html);
    const text=selection=>selection.text().replace(/\s+/g," ").trim();
    if (text($(".ts-no").first())!==trainNo || $("#rundate option[selected]").val()!==dateLabel(date))
        throw new ApiError("NOT_FOUND");
    const halts=$("#from option").toArray().map(option=>$(option).val());
    const list=$(".ls-route > .ls-stop");
    if (!halts.length || list.not(".ls-pass").length!==halts.length) throw new ApiError("SERVICE_UNAVAILABLE");
    const route=[];
    let halt=0;
    for (const node of list.toArray()) {
        const row=$(node);
        if (row.hasClass("ls-pass")) {
            for (const node of row.find(".ps-row").toArray()) {
                const stop=$(node);
                const stationCode=text(stop.find(".ps-c"));
                if (stationCode) route.push({stationCode,stationName:text(stop.find("b")),pass:true,
                    distanceKm:parseFloat(text(stop.find(".ps-km"))),scheduledArrival:text(stop.find(".ps-t"))});
            }
            continue;
        }
        const first=halt===0, last=halt===halts.length-1;
        const timing=row.find(".ls-time").children();
        const prefix=row.hasClass("ls-done")?"actual":"estimated";
        route.push({stationCode:halts[halt++],stationName:text(row.find(".ls-info > b")),
            platformNumber:text(row.find(".ls-meta")).match(/PF\s+(\w+)/)?.[1],
            [prefix+"Arrival"]:first?null:text(timing.first()),
            [prefix+"Departure"]:last?null:text(timing.eq(first?0:1))});
    }
    const message=text($(".ls-pos").first());
    const code=text($(".ls-now .ls-info > b").first()).match(/\(([A-Z0-9]+)\)\s+at\b/)?.[1];
    let current=route.findIndex(station=>station.stationCode===code);
    const label=text($(".ls-st").first())+" "+message;
    const arrived=/^Arrived at\b/i.test(message) && list.not(".ls-pass").last().hasClass("ls-done");
    const status=/cancelled/i.test(label)?"cancelled":arrived || /reached destination|arrived at destination|journey completed/i.test(label)
        ?"completed":/not started|yet to start|scheduled to depart/i.test(label)?"not_started":current>=0?"running":"unknown";
    if (status==="completed") current=route.length-1;
    if (status==="not_started") current=-1;
    return {trainName:text($(".ts-name").first()),route,current,status,message,
        updatedAt:text($(".ls-upd").first()).replace(/^Updated\s+/i,"")};
}

async function lookup(trainNo,date,{signal}={}) {
    const url="https://erail.in/train-running-status/"+trainNo+"?date="+encodeURIComponent(dateLabel(date));
    return parse(await fetchData(url,{signal,responseType:"text"}),trainNo,date);
}

module.exports={lookup,parse};
