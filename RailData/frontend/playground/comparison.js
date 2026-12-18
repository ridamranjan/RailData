/* global module */
"use strict";

const RailComparison = (() => {
    async function loadSchedules(number, providers, get = fetch) {
        if (!/^\d{5}$/.test(number)) throw new Error("Invalid train number");
        const empty = status => [...providers,"Combined"].map(provider=>({provider,status}));
        try {
            const path = "/playground/comparison/" + number;
            const response = await get(path, { cache: "no-store", redirect: "error", mode: "same-origin" });
            if (response.status === 404) return empty("No record");
            const {data,comparison} = await response.json();
            if (!response.ok || data?.trainInfo?.train_no !== number || !comparison?.selected) {
                return empty("Read failed");
            }
            const records = providers.map(provider => ({
                provider, data: comparison.records[provider], status: "No record"
            }));
            return [...records, { provider:"Combined", data, selected:comparison.selected }];
        } catch {
            return empty("Read failed");
        }
    }

    function compareRows(records, route, byNumber = false) {
        const rows = [];
        const selected = records.at(-1)?.selected;
        function add(group, label, values, source) {
            const keys = (selected ? values.slice(0,-1) : values).map(value => {
                if (Array.isArray(value)) return value.length ? JSON.stringify([...value].sort()) : null;
                if (value == null || String(value).trim() === "") return null;
                return String(value).trim().replace(/\s+/g, " ").toUpperCase();
            });
            const distinct = new Set(keys.filter(key => key !== null));
            const missing = keys.map((key,i) => key === null && Boolean(records[i].data));
            const conflict = distinct.size > 1;
            const gap = distinct.size > 0 && missing.some(Boolean);
            rows.push({group, label, values, missing, conflict, gap, source});
        }
        const read = getter => records.map(r => r.data && getter(r.data));
        if (byNumber === "name") {
            const numbers = new Set(records.flatMap(record=>[...record.data?.keys() ?? []]));
            for (const number of [...numbers].sort()) {
                for (const [key,label] of Object.entries({trainName:"Train name",daysOfRun:"Days of run",trainType:"Train type",
                    sourceDeparture:"Departure",travelMinutes:"Travel time (min)",scheduleFetchedAt:"Schedule fetched"})) {
                    add(number,label,read(trains=>trains.get(number)?.[key]));
                }
            }
            return rows;
        }
        if (byNumber) {
            for (const [field,label] of Object.entries({train_no:"Train number",train_name:"Train name",running_days:"Days of run",type:"Train type"})) {
                add("", label, read(({trainInfo}) => field === "running_days"
                    ? ["MON","TUE","WED","THU","FRI","SAT","SUN"].filter((_,i)=>trainInfo.running_days?.[i]==="1").join(", ") || null
                    : trainInfo[field]), selected?.trainInfo[field]);
            }
            return rows;
        }
        if (!route) {
            const labels = {
                train_no:"Train number",train_name:"Train name",type:"Train type",type_code:"Type code",
                from_stn_name:"Origin",from_stn_code:"Origin code",to_stn_name:"Destination",
                to_stn_code:"Destination code",from_time:"Departure",to_time:"Arrival",
                travel_time:"Travel time",total_distance:"Distance (km)",destination_day:"Arrival day",
                running_days:"Running days",classes:"Travel classes",pantry_type:"Pantry",train_name_hindi:"Hindi name"
            };
            for (const [field,label] of Object.entries(labels)) add("",label,read(d=>d.trainInfo[field]),selected?.trainInfo[field]);
            add("", "Stops", read(d=>d.route.length),selected?.trainInfo.stops);
            return rows;
        }
        // Match stations by code and visit, even when a provider omits a stop.
        const visits = new Set();
        const indexes = records.map(({data})=>{
            const counts = new Map();
            const stops = new Map();
            data?.route.forEach((stop,index)=>{
                const count = (counts.get(stop.stnCode) ?? 0) + 1;
                counts.set(stop.stnCode,count);
                const key = stop.stnCode + (count > 1 ? " · visit " + count : "");
                visits.add(key);
                stops.set(key,{...stop,position:index+1});
            });
            return stops;
        });
        const labels = {position:"Stop number",stnName:"Station",day:"Day",arrival:"Arrival",
            departure:"Departure",haltMinutes:"Halt (min)",distance:"Distance (km)",platform:"Platform",
            stationNameHindi:"Hindi name",division:"Division",daysOfArrival:"Arrival days",
            directionChangeCount:"Direction changes",latitude:"Latitude",longitude:"Longitude"};
        for (const key of visits) {
            const position = indexes.at(-1).get(key)?.position;
            for (const [field,label] of Object.entries(labels)) {
                add(key,label,indexes.map(index=>{
                    const stop = index.get(key);
                    return stop?.[field] ?? stop?.coordinates?.[field];
                }),selected?.route[position-1]?.[field]);
            }
        }
        return rows;
    }

    return { loadSchedules, compareRows };
})();

if (typeof module !== "undefined") module.exports = RailComparison;
