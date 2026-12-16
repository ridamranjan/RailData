"use strict";

const {load} = require("cheerio");
const fetchData = require("../../fetch");

module.exports = async function board(station,signal,date) {
    const today = new Date(Date.now()+330*60000).toISOString().slice(0,10);
    const day = !date || date === today ? "today" : date > today ? "tomorrow" : null;
    if (!day) throw new (require("../../error").ApiError)("INVALID_DATE");
    const html = await fetchData("https://railtribe.in/live/station/"+station.toLowerCase()+"?day="+day,
        {signal,timeoutMs:8000,responseType:"text"});
    const $ = load(html);
    if (!$("h1").text().includes("("+station+")")) return [];
    const rows = [];
    for (const row of $(".lv-row").toArray()) {
        const platform = $(row).attr("data-pf");

        const number = $(row).find(".lv-no").text().trim();
        const times = $(row).find(".lv-time b").toArray().map(el=>{
            const match = $(el).text().trim().match(/^(\d{1,2}):(\d{2}) (AM|PM)$/);
            if (!match) return "";
            return String(Number(match[1])%12+(match[3]==="PM"?12:0)).padStart(2,"0")+":"+match[2];
        });
        const [sourceName,destinationName] = $(row).find(".lv-train small").text().split("·")[0].trim().split(" → ");
        const starts = $(row).attr("data-k") === "s";
        rows.push({trainNo:number,trainName:$(row).find(".lv-train b").first().text().trim(),
            sourceName:destinationName ? sourceName : null,destinationName,
            arrival:starts ? null : times[0],departure:starts ? times.at(-1) : times[1],
            platformNumber:/^[1-9][0-9]*[A-Z]?$/.test(platform) ? platform : null});
    }
    return rows;
};
