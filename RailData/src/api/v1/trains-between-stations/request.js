"use strict";

const {DatabaseSync}=require("node:sqlite");
const {existsSync}=require("node:fs");
const {join}=require("node:path");
const {ApiError}=require("../../../common/error");
const normalize=require("../train-information/normalize");
const defaultFile=join(__dirname,"../../../../database/train-information.sqlite");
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
            return {
                trainNo:info.train_no,trainName:info.train_name,trainType:info.type,
                departure:start.departure,arrival:end.arrival,arrivalDay,
                travelMinutes:(arrivalDay-1)*1440+minutes(end.arrival)-minutes(start.departure),
                distanceKm:Number((Number(end.distance)-Number(start.distance)).toFixed(3)),
                daysOfRun:days.length===7 ? "DAILY" : days.join(", ") || null,
                classes:info.classes
            };
        }
    }
}

module.exports=function between(origin,destination,{databaseFile=defaultFile,via,date}={}) {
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
    const trains=[];
    if (existsSync(databaseFile)) {
        const db=new DatabaseSync(databaseFile,{readOnly:true});
        try {
            db.exec("PRAGMA busy_timeout=5000");
            const indexed=require("../../../common/trains/consensus").attach(db,databaseFile);
            if (indexed) {
                const matches=db.prepare(`SELECT s.payload FROM consensus.stops a
                    JOIN consensus.stops b ON a.train_no=b.train_no
                    JOIN consensus.schedules s ON s.train_no=a.train_no
                    WHERE a.code=? AND b.code=?`);
                for (const row of matches.iterate(from,to)) {
                    const train=segment(JSON.parse(row.payload).data,from,to,via,weekday);
                    if (train) trains.push(train);
                }
            }
            if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='provider_schedules'").get()) {
                // Pick one complete route before filtering so an obsolete stop cannot reappear.
                const rows=db.prepare(`
                    WITH ranked AS (
                        SELECT rowid AS id, row_number() OVER (
                            PARTITION BY train_no ORDER BY fetched_at DESC, provider
                        ) AS priority FROM provider_schedules
                        ${indexed ? "WHERE train_no NOT IN (SELECT train_no FROM consensus.schedules)" : ""}
                    )
                    SELECT train_no,schedule FROM provider_schedules
                    WHERE rowid IN (SELECT id FROM ranked WHERE priority=1)
                      AND instr(schedule,?) AND instr(schedule,?)
                `);
                for (const row of rows.iterate(JSON.stringify(from),JSON.stringify(to))) {
                    let data;
                    try { data=normalize(JSON.parse(row.schedule),row.train_no).data; }
                    catch (error) {
                        if (error instanceof SyntaxError || error instanceof ApiError) continue;
                        throw error;
                    }
                    const train=segment(data,from,to,via,weekday);
                    if (train) trains.push(train);
                }
            }
        } finally { db.close(); }
    }
    trains.sort((a,b)=>a.departure.localeCompare(b.departure)||a.trainNo.localeCompare(b.trainNo));
    return {success:true,data:{from,to,via,date:date??null,count:trains.length,trains}};
};
