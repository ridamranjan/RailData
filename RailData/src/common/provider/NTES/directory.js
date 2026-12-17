"use strict";

const fetchData = require("../../fetch");
const url = "https://enquiry.indianrail.gov.in/mntes/javascripts/train_data.js";

// Parse the published array as data, never execute provider JavaScript.
function parse(text) {
    const match = /^\s*var\s+arrTrainList\s*=\s*(\[[\s\S]*\])\s*;?\s*$/.exec(text);
    if (!match) throw new Error("Unexpected NTES directory");
    const entries = JSON.parse(match[1]);
    if (!entries.length || entries.some(e=>typeof e!=="string" || !/^\d{5}-/.test(e)))
        throw new Error("Invalid NTES train entry");
    return new Map(entries.map(e=>[e.slice(0,5),e.slice(6).trim()]));
}

async function directory() {
    return parse(await fetchData(url,{responseType:"text",cache:"no-store"}));
}

async function weeklyDirectory() {
    const trains = await directory();
    // The national list normally contains over 13,000 distinct trains.
    // A partial export must not exclude thousands of eligible schedules.
    if (trains.size<10000) throw new Error("Incomplete NTES directory");
    return trains;
}

module.exports = {directory,weeklyDirectory,parse};
