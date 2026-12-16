"use strict";

const { load } = require("cheerio");
const fetchData = require("../../fetch");

module.exports = async function stationRows(code, signal) {
    const $ = load(await fetchData("https://etrain.info/station/"+code+"/all",
        {signal,timeoutMs:8000,responseType:"text"}));
    if (!$("title").text().includes("("+code+")")) return [];
    const rows = [];
    for (const node of $("tr[data-train]").toArray()) {
        let row;
        try { row = JSON.parse($(node).attr("data-train")); } catch { continue; }
        if (!row || !/^[01]{7}$/.test(row.dy)) continue;
        const classes = $(node).find("td").last().find("span").toArray()
            .map(el=>$(el).text().trim()).filter(value=>/^[A-Z0-9]{2,4}$/.test(value));
        // The station board displays Sunday first. RailData starts on Monday.
        rows.push({trainNo:row.num,trainName:row.name,source:row.s,destination:row.d,arrival:row.st,departure:row.dt,
            runningDays:row.dy.slice(1)+row.dy[0],classes:classes.join(",")});
    }
    return rows;
};
