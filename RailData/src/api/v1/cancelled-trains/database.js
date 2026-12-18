"use strict";
const { istTimestamp } = require("../../../common/time");
const {join,dirname} = require("node:path");
const {DatabaseSync} = require("node:sqlite");
const file = join(__dirname,"../../../../database/ntes-exceptions.sqlite");

function station(text) {
    const match = text?.trim().match(/^(.+?)\s*\(([A-Z0-9]+)\)$/);
    return match ? {name:match[1].trim(),code:match[2]} : text ? {name:text.trim(),code:null} : null;
}

function stationLookup() {
    const {DatabaseSync} = require("node:sqlite");
    const path = join(dirname(file),"station-amenities.sqlite");
    const codes = new Map();
    const key = name=>name.toUpperCase().replace(/[^A-Z0-9]/g,"").replace(/JUNCTION$/,"JN");
    if (require("node:fs").existsSync(path)) {
        const stations = new DatabaseSync(path,{readOnly:true});
        try {
            for (const {name,code} of stations.prepare("SELECT name,code FROM station_directory WHERE name IS NOT NULL AND code IS NOT NULL").iterate()) {
                const k = key(name);
                codes.set(k,codes.has(k) && codes.get(k)!==code ? null : code);
            }
        } finally { stations.close(); }
    }
    const {profiles}=require("../../../common/stations/profiles");
    for (const [code,profile] of profiles(path)) {
        if (!profile.stationName) continue;
        const k=key(profile.stationName);
        if (k) codes.set(k,codes.has(k) && codes.get(k)!==code ? null : code);
    }
    return text=>{
        const point = station(text);
        if (point) point.code ??= codes.get(key(point.name)) || null;
        return point;
    };
}

function formatTime(time) {
    const d = new Date(time);
    return d.toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"})
        .replaceAll(" ","-").replace("-Sept-","-Sep-")+" "+d.toISOString().slice(11,16);
}

function normalize(r,lookup=station) {
    const events = [];
    const fallback = {cancelled:"fully_cancelled",new_destination:"partially_cancelled",
        new_source:"partially_cancelled",diverted:"diverted",rescheduled:"rescheduled"};
    for (const part of (r.message || "").split(/\]\s*\[/)) {
        const message = part.trim();
        const segment = message.match(/(?:Cancelled from|Diverted between):\s*(.+?) to (.+?\))(?=\. Now|$)/i);
        const points = {from:station(segment?.[1]),to:station(segment?.[2])};
        if (/partially cancelled/i.test(message)) {
            const changed = message.match(/New (Source|Destination):\s*(.+)$/i);
            events.push({status:"partially_cancelled",cancelledSegment:points,
                newSource:changed?.[1]==="Source"?station(changed[2]):null,
                newDestination:changed?.[1]==="Destination"?station(changed[2]):null,message});
        } else if (/diverted/i.test(message)) {
            events.push({status:"diverted",diversion:{...points,route:[]},message});
        } else if (/rescheduled/i.test(message)) {
            const time = message.match(/Source:\s*(.*?) at (\d\d:\d\d) (\d{1,2}-[A-Za-z]+) \((\d+):(\d\d) hrs\. late\)/i);
            events.push({status:"rescheduled",source:station(time?.[1]),revisedDeparture:time?.[2]??null,
                newStartDate:time?.[3]??null,rescheduleMins:time?Number(time[4])*60+Number(time[5]):null,message});
        } else if (/is cancelled/i.test(message)) events.push({status:"fully_cancelled",cancelledSegment:null,message});
    }
    const primary = fallback[r.status];
    if (primary && !events.some(e=>e.status===primary)) events.push({status:primary,message:r.message});
    const journeyDate = r.start_date.split("-").reverse().join("-");
    const checked = istTimestamp(Date.parse(r.checked_at));
    const base = {trainNo:r.train_no,trainName:r.train_name,journeyDate,
        route:{source:lookup(r.source),destination:lookup(r.destination)},trainType:null,
        reportedAt:checked.slice(0,10).split("-").reverse().join("-")+" "+checked.slice(11,19)+" IST",
        sourceUpdatedAt:null,reason:null};
    return events.map(event=>{
        const {status,message}=event;
        const row = {...base,status,message};
        if (status==="diverted") row.diversion=event.diversion??{from:null,to:null,route:[]};
        else if (status==="rescheduled") {
            const minutes = event.rescheduleMins??null;
            let revised = null, original = null;
            if (event.newStartDate && minutes!==null) {
                const start = Date.parse(r.start_date);
                const year = Number(r.start_date.slice(0,4));
                const time = [year,year+1].map(y=>Date.parse(event.newStartDate+"-"+y+" "+event.revisedDeparture+" UTC"))
                    .find(t=>t>=start && t-start<7*86400000);
                if (time!==undefined) {
                    revised=formatTime(time);
                    original=formatTime(time-minutes*60000);
                }
            }
            Object.assign(row,{rescheduleMins:minutes,originalStart:original,newStartDate:revised,revisedDeparture:revised,trainSubType:null});
        } else row.cancelledSegment=event.cancelledSegment??null;
        return row;
    });
}

function prepare(db) {
    db.exec("CREATE TABLE IF NOT EXISTS normalized_status(start_date TEXT, train_no TEXT, payload TEXT NOT NULL, PRIMARY KEY(start_date,train_no))");
    const lookup = stationLookup();
    const insert = db.prepare("INSERT OR IGNORE INTO normalized_status VALUES(?,?,?)");
    const get = db.prepare("SELECT * FROM train_status WHERE train_no=? AND start_date=?");
    function store(row) {
        insert.run(row.start_date,row.train_no,JSON.stringify(normalize(row,lookup)));
    }
    db.exec("BEGIN IMMEDIATE");
    try {
        const missing = db.prepare("SELECT t.* FROM train_status t LEFT JOIN normalized_status n USING(start_date,train_no) WHERE n.train_no IS NULL");
        for (const row of missing.iterate()) store(row);
        db.exec("COMMIT");
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
    return (no,date)=>store(get.get(no,date));
}
if (require.main===module) {
    const db = new DatabaseSync(file);
    try { prepare(db); } finally { db.close(); }
}
module.exports={normalize,prepare,file};
