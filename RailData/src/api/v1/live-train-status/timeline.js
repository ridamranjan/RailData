"use strict";
const {DatabaseSync}=require("node:sqlite");
const {existsSync}=require("node:fs");
const {join,dirname}=require("node:path");
const {ntesDate}=require("../../../common/provider/NTES/live");
const {stationReader}=require("../../../common/stations/database");
const {profiles}=require("../../../common/stations/profiles");

// Use only locally stored names. Missing translations must not block live tracking.
function translations(stops,trainNo,databaseFile) {
    const names=new Map();
    let trainName=null,db;
    const file=join(databaseFile?dirname(databaseFile):join(__dirname,"../../../../database"),"station-timetable.sqlite");
    if (databaseFile===":memory:" || !existsSync(file)) return {names,trainName};
    try {
        db=new DatabaseSync(file,{readOnly:true});
        const board=db.prepare("SELECT payload FROM station_timetable WHERE provider='ntes' AND station=? ORDER BY journey_date DESC LIMIT 1");
        for (const {stationCode} of stops) {
            const row=board.get(stationCode);
            if (!row) continue;
            for (const train of JSON.parse(row.payload).data.trains) {
                if (train.trainNo===trainNo && train.trainNameHindi) trainName ??= train.trainNameHindi.replace(/-/g," ");
                for (const key of ["source","destination"]) {
                    const name=train[key+"NameHindi"];
                    if (name && !names.has(train[key])) names.set(train[key],name);
                }
            }
        }
    } catch (error) {
        if (error.code!=="ERR_SQLITE_ERROR" && !(error instanceof SyntaxError)) throw error;
    } finally { db?.close(); }
    return {names,trainName};
}

const pad=n=>String(n).padStart(2,"0");
const hhmm=n=>pad(Math.floor(n/60))+":"+pad(n%60);
const round=n=>Number(n.toFixed(2));
function minute(value,year) {
    if (!value) return null;
    const [time,day]=value.split(" ");
    const stamp=Date.parse(day+"-"+year+" "+time+" UTC");
    return Number.isFinite(stamp)?stamp/60000:null;
}
function elapsed(a,b) {
    if (a==null || b==null) return null;
    let delta=b-a;
    // NTES omits the year on each row. Correct December to January rollover.
    if (Math.abs(delta)>180*1440) {
        const year=new Date(a*60000).getUTCFullYear();
        const days=(Date.UTC(year+1,0)-Date.UTC(year,0))/86400000;
        delta-=Math.sign(delta)*days*1440;
    }
    return delta;
}
function event(raw,year,terminal) {
    if (terminal) return {scheduled:terminal,actual:terminal,delay:""};
    const scheduled=raw?.scheduled ?? null,actual=raw?.actual ?? null;
    const diff=elapsed(minute(scheduled,year),minute(actual,year));
    return {scheduled,actual,delay:diff==null?null:diff===0?"On Time":(diff<0?"-":"")+hhmm(Math.abs(diff))};
}

module.exports=function timeline(run,trainNo,date,databaseFile) {
    const {route,current}=run;
    const year=Number(date.slice(0,4));
    const stops=route.filter(s=>!s.pass);
    const hindi=translations(stops,trainNo,databaseFile);
    const stationFile=databaseFile && join(dirname(databaseFile),"station-amenities.sqlite");
    const directory=databaseFile===":memory:"?new Map():profiles(databaseFile);
    let travelMinutes=0,previous=-1;
    const passages=new Map();
    for (const [i,s] of route.entries()) {
        if (s.pass) continue;
        if (previous>=0) {
            const from=route[previous];
            const start=minute(from.departure?.scheduled,year);
            const duration=elapsed(start,minute(s.arrival?.scheduled,year));
            travelMinutes=duration>0 ? travelMinutes+duration : NaN;
            const distance=s.distanceKm-from.distanceKm;
            for (let j=previous+1;j<i;j++) {
                const ratio=(route[j].distanceKm-from.distanceKm)/distance;
                if (duration>0 && distance>0 && ratio>=0 && ratio<=1)
                    passages.set(j,hhmm((start+Math.floor(duration*ratio))%1440));
            }
        }
        previous=i;
    }
    const delays=[];
    let reader, timeline;
    function projectStop(s,i) {
        const profile=directory.get(s.stationCode);
        const row={type:s.pass?"intermediate":"stoppage",stationCode:s.stationCode,
            stationName:s.stationName || profile?.stationName || null};
        if (!s.pass) row.stationNameHindi=hindi.names.get(s.stationCode) ?? null;
        row.distanceKm=Number.isFinite(s.distanceKm)?String(s.distanceKm):null;
        if (s.pass) {
            const scheduled=passages.get(i) ?? null;
            const actual=i===current ? run.message?.match(/\bat (\d\d:\d\d)\b/)?.[1] : null;
            row.arrival=actual?{scheduled,actual}:{scheduled};
            row.departure={...row.arrival};
            if (scheduled && actual) {
                const mins=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
                const delta=mins(actual)-mins(scheduled);
                delays.push(delta-1440*Math.round(delta/1440));
            }
        } else {
            row.platform=s.platformNumber ?? null;
            row.arrival=event(s.arrival,year,i===0?"SRC":null);
            row.departure=event(s.departure,year,i===route.length-1?"DSTN":null);
            if (i<=current) {
                const e=s.actualDeparture?s.departure:s.actualArrival?s.arrival:null;
                const diff=elapsed(minute(e?.scheduled,year),minute(e?.actual,year));
                if (diff!=null) delays.push(diff);
            }
        }
        row.status=i===current?"current":i<current?"passed":"upcoming";
        const location=profile?.lat!=null && profile.lon!=null ? profile :
            databaseFile===":memory:" ? null : (reader ??= stationReader(stationFile)).get(s.stationCode,profile);
        row.coordinates=location?.lat!=null && location.lon!=null ? {latitude:location.lat,longitude:location.lon} : null;
        return row;
    }
    try { timeline=route.map(projectStop); }
    finally { reader?.close(); }
    const totalStations=route.length;
    const totalDistanceKm=route.at(-1)?.distanceKm;
    const currentDistanceKm=route[current]?.distanceKm ?? (run.status==="not_started"?0:null);
    const delay=run.message?.match(/Delay:\s*(\d+):(\d\d)/i);
    const trainDelay=delay ? Number(delay[1])*60+Number(delay[2]) :
        delays.length ? Math.round(delays.reduce((a,b)=>a+b,0)/delays.length) : null;
    return {success:true,data:{trainNo,trainName:run.trainName,trainNameHindi:hindi.trainName,date:ntesDate(date),
        statusNote:run.message,lastUpdate:run.updatedAt,totalStations,totalStoppageStations:stops.length,
        currentStationCode:route[current]?.stationCode ?? null,trainDelay,totalDistanceKm,
        averageSpeedKmph:travelMinutes>0?round(totalDistanceKm*60/travelMinutes):null,
        progress:{journeyStatus:run.status,currentStationIndex:current>=0?current+1:null,totalStations,
            passedStations:run.status==="completed"?totalStations:Math.max(0,current),remainingStations:totalStations-current-1,currentDistanceKm,
            distanceRemainingKm:currentDistanceKm!=null && totalDistanceKm!=null?totalDistanceKm-currentDistanceKm:null,
            percent:currentDistanceKm!=null && totalDistanceKm>0?round(currentDistanceKm*100/totalDistanceKm):null},timeline,coachPosition:run.coachPosition ?? []}};
};
