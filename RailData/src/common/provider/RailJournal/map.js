"use strict";
const fetchData=require("../../fetch");
const {ApiError}=require("../../error");
const url="https://media.railjournal.in/rail-data/markers/current-web.txt?schema=web-v1";
const months="Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const pad=n=>String(n).padStart(2,"0");

// RailJournal omits the year on recent journeys, including across New Year.
function localDate(value,sweep) {
    const m=/^(\d{1,2}) ([A-Za-z]{3})(?: (\d{2}|\d{4}))?(?: (\d{2}:\d{2}))?$/.exec(value);
    if (!m) return null;
    const month=months.indexOf(m[2])+1;
    let year=m[3]?Number(m[3])+(m[3].length===2?2000:0):Number(sweep.slice(0,4));
    if (!m[3] && month===12 && sweep.slice(5,7)==="01") year--;
    const day=year+"-"+pad(month)+"-"+pad(m[1]);
    const ms=Date.parse(day+"T00:00:00Z");
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10)!==day) return null;
    return m[4]?day+"T"+m[4]+":00.000+05:30":day;
}

function parse(snapshot,station,train) {
    const sweep=snapshot?.timestamp;
    if (!snapshot?.status || !Array.isArray(snapshot.data) ||
        (snapshot.count!=null && Number(snapshot.count)!==snapshot.data.length) || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(sweep))
        throw new ApiError("SERVICE_UNAVAILABLE");
    const lastSweepAt=sweep.replace(" ","T")+".000+05:30";
    const trains=[];
    const seen=new Set();
    for (const row of snapshot.data) {
        const trainNo=row?.train_no;
        const day=localDate(row?.start_date,sweep);
        if (!/^\d{5}$/.test(trainNo) || !day || seen.has(trainNo+day)) continue;
        seen.add(trainNo+day);
        const info=train(trainNo);
        const time=localDate(row.actual_time,sweep);
        trains.push({trainNo:String(trainNo),journeyDate:day.split("-").reverse().join("-"),
            trainName:info?.train_name || row.train_name || null,
            trainType:info?.train_type?.replaceAll("_"," ") || row.train_type || null,
            currentStation:station(row.station_code),
            upcomingStation:station(row.next_station_code,row.next_station_lat,row.next_station_lon),
            lastChangedAt:time?.includes("T") && Number.isFinite(Date.parse(time))?time:null});
    }
    if (!trains.length && snapshot.count!==0) throw new ApiError("SERVICE_UNAVAILABLE");
    trains.sort((a,b)=>a.journeyDate.split("-").reverse().join("").localeCompare(b.journeyDate.split("-").reverse().join("")) ||
        a.trainNo.localeCompare(b.trainNo));
    return {success:true,data:{lastSweepAt,count:trains.length,
        mappedCount:trains.filter(t=>t.currentStation?.lat!=null).length,trains}};
}

async function lookup() {
    try {
        return await fetchData(url,{responseType:"json",timeoutMs:15000});
    } catch {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
}
module.exports={lookup,parse};
