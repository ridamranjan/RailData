"use strict";
const {load} = require("cheerio");
const fetchData = require("../../fetch");
const {ApiError} = require("../../error");

const clock = value => typeof value==="string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;
function delay(scheduled,actual,reported,reference=0) {
    if (!scheduled || !actual) return null;
    const minutes = time => Number(time.slice(0,2))*60+Number(time.slice(3));
    const delta = minutes(actual)-minutes(scheduled);
    // A reported arrival delay also disambiguates runs delayed across midnight.
    if (Number.isInteger(reported) && (reported-delta)%1440===0) return reported;
    return delta+1440*Math.round((reference-delta)/1440);
}

function parse(html,trainNo,date) {
    const raw = load(html)("#__NEXT_DATA__").text();
    if (!raw) throw new ApiError("SERVICE_UNAVAILABLE");
    const run = JSON.parse(raw).props?.pageProps?.ltsData;
    if (!run?.success || String(run.train_number)!==trainNo || run.train_start_date!==date ||
        run.at_dstn!==true || !run.previous_stations?.length || !run.destination ||
        run.current_station_code!==run.destination) throw new ApiError("NOT_FOUND");

    // Upcoming stops carry forecasts. Only read passed stops and the reached terminus.
    const stops = [...run.previous_stations];
    if (stops[0].station_code!==run.source) throw new ApiError("NOT_FOUND");
    if (stops.at(-1).station_code!==run.destination) stops.push({
        station_code:run.destination,station_name:run.dest_stn_name || run.current_station_name,
        sta:run.cur_stn_sta,eta:run.eta,arrival_delay:run.delay,platform_number:run.platform_number
    });
    const stations = stops.map((stop,i)=>{
        const scheduledArrival = i ? clock(stop.sta) : null;
        const scheduledDeparture = i<stops.length-1 ? clock(stop.std) : null;
        const actualArrival = i ? clock(stop.eta) : null;
        const actualDeparture = i<stops.length-1 ? clock(stop.etd) : null;
        const arrivalDelay = delay(scheduledArrival,actualArrival,stop.arrival_delay);
        return {
            stationCode:stop.station_code,stationName:stop.station_name?.replace(/~+$/,"").trim() || null,
            scheduledArrival,actualArrival,arrivalDelay,
            scheduledDeparture,actualDeparture,departureDelay:delay(scheduledDeparture,actualDeparture,stop.departure_delay,arrivalDelay ?? 0),
            platformNumber:stop.platform_number ? String(stop.platform_number) : null
        };
    });
    if (!stations.some(s=>s.actualArrival || s.actualDeparture)) throw new ApiError("NOT_FOUND");
    return {trainNo,trainName:run.train_name?.trim() || null,journeyDate:date,totalStations:stations.length,stations};
}

async function lookup(trainNo,date,days,signal) {
    const url = "https://www.railyatri.in/live-train-status/"+trainNo+"?start_day="+days+"&start_date="+days;
    try {
        return parse(await fetchData(url,{signal,responseType:"text"}),trainNo,date);
    } catch (error) {
        if (error instanceof ApiError || signal?.aborted) throw error;
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
}
module.exports = {lookup,parse};
