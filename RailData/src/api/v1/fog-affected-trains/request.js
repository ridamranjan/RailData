"use strict";
const report = require("../cancelled-trains/request");
const winter = require("./winter-2026.json");

function evidence(row,date) {
    const reason = row.reason || row.message || "";
    if (/\b(?:no|not|unrelated to)\b.{0,30}\bfog(?:gy)?\b/i.test(reason)) return null;
    if (/\b(?:fog|foggy)\b|कोहर[ाे]/i.test(row.reason || "") ||
        /(?:due to|because of|owing to|on account of|reason\s*:)\s*(?:dense |heavy |thick |winter )*fog(?:gy)?\b|कोहरे के कारण/i.test(reason))
        return "NTES";
    if (row.status!=="fully_cancelled" || row.reason || /due to|because of|owing to|on account of/i.test(reason)) return null;
    const rule = winter.trains[row.trainNo];
    if (!rule || date<rule.from || date>rule.to) return null;
    // The winter schedule uses Sunday = 0. A null list covers all operating days.
    if (rule.days && !rule.days.includes(new Date(date).getUTCDay())) return null;
    return "winter_schedule";
}

module.exports = function fogReport(options) {
    const {data,scan} = report(options);
    const journeyDate = scan.journeyDate.split("-").reverse().join("-");
    const matches = new Map();
    for (const row of Object.values(data).flat()) {
        const source = evidence(row,journeyDate);
        if (!source) continue;
        if (!matches.has(row.trainNo)) matches.set(row.trainNo,{
            trainNo:row.trainNo,trainName:row.trainName,route:row.route,reportedAt:row.reportedAt,disruptions:[]
        });
        const {trainNo,trainName,route,reportedAt,journeyDate:displayDate,...details}=row;
        matches.get(trainNo).disruptions.push({...details,evidence:source});
    }
    const trains = [...matches.values()].sort((a,b)=>a.trainNo.localeCompare(b.trainNo));
    return {success:true,data:{journeyDate,count:trains.length,trains,coverage:"partial",
        scheduleSource:trains.some(t=>t.disruptions.some(d=>d.evidence==="winter_schedule")) ? winter.source : null},scan};
};
