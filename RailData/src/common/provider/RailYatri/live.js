"use strict";
const {load}=require("cheerio");
const fetchData=require("../../fetch");
const {ApiError}=require("../../error");

function parse(html,trainNo,date) {
    const raw=load(html)("#__NEXT_DATA__").text();
    if (!raw) throw new ApiError("SERVICE_UNAVAILABLE");
    const d=JSON.parse(raw).props?.pageProps?.ltsData;
    if (!d?.success || String(d.train_number)!==trainNo || d.train_start_date!==date)
        throw new ApiError("NOT_FOUND");
    const rows=new Map();
    const current=d.si_no;
    function add(s,pass,past) {
        if (!s.station_code || !Number.isInteger(s.si_no)) return;
        const first=s.station_code===d.source && s.distance_from_source===0;
        const last=s.station_code===d.destination;
        const stop={stationCode:s.station_code,stationName:s.station_name?.replace(/~+$/,"").trim(),
            pass,distanceKm:s.distance_from_source,platformNumber:s.platform_number};
        if (!pass) {
            if (!first) {
                stop.scheduledArrival=s.sta;
                stop[past || (s.si_no===current && d.status==="A")?"actualArrival":"estimatedArrival"]=s.eta;
            }
            if (!last) {
                stop.scheduledDeparture=s.std;
                stop[past?"actualDeparture":"estimatedDeparture"]=s.etd;
            }
        }
        rows.set(s.si_no,stop);
    }
    for (const [stations,past] of [[d.previous_stations,true],[d.upcoming_stations,false]]) {
        for (const s of stations || []) {
            add(s,false,past);
            for (const intermediate of s.non_stops || []) add(intermediate,true,past);
        }
    }
    if (!rows.size) throw new ApiError("NOT_FOUND");
    if (!rows.has(current) && d.current_station_code) {
        add({si_no:current,station_code:d.current_station_code,station_name:d.current_station_name,
            distance_from_source:d.distance_from_source,platform_number:d.platform_number,
            sta:d.cur_stn_sta,std:d.cur_stn_std,eta:d.eta,etd:d.etd},d.status==="T" && !d.at_dstn,d.at_dstn || d.status==="D");
    }
    const order=[...rows.keys()].sort((a,b)=>a-b);
    const route=order.map(i=>rows.get(i));
    const index=order.indexOf(current);
    return {trainName:d.train_name?.trim(),updatedAt:d.update_time || null,route,
        current:d.current_station_code && route[index]?.stationCode!==d.current_station_code
            ? route.findIndex(s=>s.stationCode===d.current_station_code) : index,
        status:d.at_dstn?"completed":d.at_src && !d.previous_stations?.length && d.status!=="D"?"not_started":"running"};
}

async function lookup(trainNo,date,{signal,days}) {
    const url="https://www.railyatri.in/live-train-status/"+trainNo+"?start_day="+days+"&start_date="+days;
    return parse(await fetchData(url,{signal,responseType:"text"}),trainNo,date);
}
module.exports={lookup,parse};
