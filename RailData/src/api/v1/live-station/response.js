"use strict";

const {profiles}=require("../../../common/stations/profiles");
const {stationReader}=require("../../../common/stations/database");
const consensus=require("../../../common/trains/consensus");

// Convert the two cells from a single NTES row. Never infer one event from the other.
function event(cell,terminal) {
    const cancelled=/\bcancelled\b/i.test(cell?.status || "");
    const actual=cancelled ? "Cancelled" : cell?.time || cell?.marker || (!cell ? terminal : "");
    const delay=cell?.time && !cancelled ? cell.status || "" : "";
    return {
        actual,scheduled:cell?.scheduled || "",delay,delayed:!!delay && cell.delayMinutes>0,
        time:cell?.time ?? null,estimated:cell?.estimated ?? null,
        delayMinutes:cell?.delayMinutes ?? null,status:cell?.status ?? null
    };
}

function supplementClasses(train,station,schedule) {
    const info=schedule?.trainInfo;
    if (!info || info.from_stn_code!==train.source || info.to_stn_code!==train.destination ||
        !Array.isArray(info.classes) || !Array.isArray(schedule.route)) return "";
    const arr=train.arrival?.scheduled,dep=train.departure?.scheduled;
    if ((!arr && !dep) || !schedule.route.some(s=>s.stnCode===station &&
        (!arr || s.arrival===arr) && (!dep || s.departure===dep))) return "";
    return info.classes.join(",");
}

module.exports=function response(data,rows,hours,minutes,file) {
    const directory=profiles(file);
    const names=new Map([[data.stationCode,data.stationName]]);
    const missing=new Set();
    let reader;
    function name(code) {
        if (!code) return null;
        if (!names.has(code)) {
            const known=directory.get(code)?.stationName;
            if (!known) reader ??= stationReader(file);
            names.set(code,known || reader.get(code)?.stationName || null);
        }
        return names.get(code);
    }
    function project(train) {
        const arrival=event(train.arrival,train.source===data.stationCode?"SRC":"");
        const departure=event(train.departure,train.destination===data.stationCode?"DSTN":"");
        const cancelled=arrival.actual==="Cancelled" || departure.actual==="Cancelled" || null;
        const classes=train.classes || "";
        if (!classes && !cancelled) missing.add(train.trainNo);
        return {
            ...train,sourceName:name(train.source),dest:train.destination,destName:name(train.destination),
            runDate:train.journeyDate,platform:train.platformNumber || "",cancelled,classes,
            classesSource:classes ? "NTES" : null,
            arrival,departure
        };
    }
    let trains;
    try { trains=rows.map(project); }
    finally { reader?.close(); }
    if (missing.size) {
        const schedules=consensus.readMany(missing,file);
        for (const train of trains) {
            if (train.classes || train.cancelled) continue;
            train.classes=supplementClasses(train,data.stationCode,schedules.get(train.trainNo)?.data);
            if (train.classes) train.classesSource="Consensus";
        }
    }
    const count=trains.length;
    const window=hours+" Hrs."+(minutes?" "+minutes+" Mins.":"");
    const summary=count+" Train"+(count===1?"":"s")+" departing from/arriving at "+data.stationCode+
        "- "+data.stationName+" in next "+window+(data.to?" going to "+data.to:"");
    return {success:true,data:{...data,hours,minutes,summary,totalTrains:count,count,trains}};
};
