"use strict";
const {load} = require("cheerio");
const form = require("./form");

const legend = new Map([
    ["#bfbfbf/", "not_running_or_past"],
    ["white/red", "cancelled"],
    ["green/yellow", "new_source"],
    ["yellow/red", "new_destination"],
    ["white/orange", "diverted"],
    ["white/blue", "rescheduled"],
    ["green/", "scheduled"]
]);
const clean = text=>text.replace(/\s+/g," ").trim();
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

function parse(html,no,dates) {
    const $ = load(html);
    $("script,style").remove();
    const heading = $("h4").filter((_,el)=>clean($(el).text()).startsWith(no+" -")).first();
    const text = clean($("body").text());
    if (!heading.length) {
        if (!text.includes("No Exceptional Details found for train "+no+" !!!"))
            throw new Error("Unexpected NTES response");
        return dates.map(date=>({date,status:"no_exception_details"}));
    }
    const trainName = clean(heading.text()).slice(7).trim();
    const info = text.split(clean(heading.text())).at(-1);
    const details = info.match(/^\s*(.*?)\s+-\s+(.*?)\s+Days of Run\s*:\s*([A-Za-z, ]+?)(?=\s+[A-Z][a-z]{2}-\d{4})/);
    const meta = {trainName,source:details?.[1],destination:details?.[2],runningDays:details?.[3]};
    const days = new Map();
    $("table").each((_,table)=>{
        const month = clean($(table).find("th").first().text()).match(/^([A-Z][a-z]{2})-(\d{4})$/);
        if (!month || !months.includes(month[1])) return;
        $(table).find("td").each((_,td)=>{
            const font = $(td).find("font").first();
            const day = clean(font.text());
            if (!/^\d{1,2}$/.test(day)) return;
            const date = [month[2],String(months.indexOf(month[1])+1).padStart(2,"0"),day.padStart(2,"0")].join("-");
            const foreground = font.attr("color")?.toLowerCase();
            const background = font.css("background")?.toLowerCase() || null;
            const status = legend.get(foreground+"/"+(background||"")) || "unknown_color";
            const message = clean($(td).find("span").text()).replace(/^\[|\]$/g,"") || null;
            days.set(date,{...meta,date,status,foreground,background,message});
        });
    });
    if (!days.size) throw new Error("Missing NTES calendar");
    return dates.map(date=>days.get(date) || {...meta,date,status:"date_not_listed"});
}

async function lookup(no,dates,signal) {
    const html = await form({opt:"TrainRunning",subOpt:"excpInfo"},{trainNo:no,Excp:"Y",lan:"en"},{signal});
    return parse(html,no,dates);
}
module.exports = {parse,lookup};
