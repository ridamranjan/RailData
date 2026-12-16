"use strict";

const { load } = require("cheerio");
const fetchData = require("../../fetch");

module.exports = async function stationRows(code,signal) {
    const $ = load(await fetchData("https://www.confirmtkt.com/station/"+code,
        {signal,timeoutMs:8000,responseType:"text"}));
    if (!$("h1").text().includes("("+code+")")) return [];
    const rows = [];
    for (const node of $("tr").toArray()) {
        const cells = $(node).children("td");
        const text = i=>cells.eq(i).text().trim();
        if (cells.length !== 6 || !/^\d{5}$/.test(text(0))) continue;
        const labels = cells.eq(3).find("[aria-label]").toArray().map(el=>$(el).attr("aria-label"));
        const days = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
        const bits = days.map(day=>labels.includes(day+": runs") ? "1" :
            labels.includes(day+": does not run") ? "0" : "").join("");
        rows.push({trainNo:text(0),trainName:text(1),arrival:text(4).replace(".",":"),departure:text(5).replace(".",":"),
            runningDays:bits.length===7 ? bits : "",classes:text(2).split(/\s+/).filter(c=>/^[A-Z0-9]{2,4}$/.test(c)).join(",")});
    }
    return rows;
};
