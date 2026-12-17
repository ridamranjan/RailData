"use strict";

const {ApiError}=require("../error");
const week=["MON","TUE","WED","THU","FRI","SAT","SUN"];

function station(value) {
    if (typeof value!=="string" || !/^[a-z][a-z0-9]{0,4}$/i.test(value)) throw new ApiError("INVALID_STATION_CODE");
    return value.toUpperCase();
}

function minutes(clock) {
    return Number(clock.slice(0,2))*60+Number(clock.slice(3));
}

function segment({trainInfo:info,route},from,to,via,weekday) {
    for (let i=0;i<route.length-1;i++) {
        const start=route[i];
        if (start.stnCode!==from) continue;
        // The stop day is its arrival day. A halt can span midnight.
        const offset=Number(start.day)-1+Number(start.arrival!=="--" && start.departure<start.arrival);
        const days=week.filter((_,j)=>info.running_days?.[(j+7-offset%7)%7]==="1");
        if (weekday!==null && !days.includes(weekday)) continue;
        let passed=!via;
        for (let j=i+1;j<route.length;j++) {
            const end=route[j];
            if (end.stnCode===via) passed=true;
            if (end.stnCode!==to || !passed) continue;
            const arrivalDay=Number(end.day)-offset;
            const train={
                trainNo:info.train_no,trainName:info.train_name,trainType:info.type,
                departure:start.departure,arrival:end.arrival,arrivalDay,
                travelMinutes:(arrivalDay-1)*1440+minutes(end.arrival)-minutes(start.departure),
                distanceKm:Number((Number(end.distance)-Number(start.distance)).toFixed(3)),
                daysOfRun:days.length===7 ? "DAILY" : days.join(", ") || null,
                classes:info.classes
            };
            return {train,stops:route.slice(i,j+1)};
        }
    }
}

function filters(origin,destination,{via,date}={}) {
    const from=station(origin),to=station(destination);
    via=via===undefined ? null : station(via);
    if (from===to || via===from || via===to) throw new ApiError("BAD_REQUEST");
    let weekday=null;
    if (date!==undefined) {
        const day=new Date(date+"T00:00:00Z");
        if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(+day) || day.toISOString().slice(0,10)!==date)
            throw new ApiError("BAD_REQUEST");
        weekday=week[(day.getUTCDay()+6)%7];
    }
    return {from,to,via,date:date??null,weekday};
}

function* indexed(db,{from,to,via,weekday}) {
    const matches=db.prepare(`SELECT s.payload FROM consensus.stops a
        JOIN consensus.stops b ON a.train_no=b.train_no
        JOIN consensus.schedules s ON s.train_no=a.train_no
        WHERE a.code=? AND b.code=? ORDER BY a.train_no`);
    for (const row of matches.iterate(from,to)) {
        const match=segment(JSON.parse(row.payload).data,from,to,via,weekday);
        if (match) yield match;
    }
}

module.exports={filters,segment,indexed};
