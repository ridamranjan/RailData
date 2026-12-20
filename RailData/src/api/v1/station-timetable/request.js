"use strict";
const { istDate } = require("../../../common/time");

const { load } = require("cheerio");
const { ApiError } = require("../../../common/error");
const database = require("./database");
const form = require("../../../common/provider/NTES/form");
const boards = new Map([
    ["etrain",require("../../../common/provider/eTrain/station")],
    ["confirmtkt",require("../../../common/provider/ConfirmTKT/station")],
    ["railtribe",require("../../../common/provider/RailTribe/station")]
]);
const fields = "trainNo trainName source sourceName destination destinationName trainType classes runningDays arrival departure trainNameHindi sourceNameHindi destinationNameHindi platformNumber".split(" ");

function response(station,label,rows) {
    const trains = rows.map(row=>Object.fromEntries(fields.map(key=>{
        const value = row[key];
        if (["arrival","departure"].includes(key) && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return [key,null];
        return [key,value || null];
    })));
    trains.sort((a,b)=>(a.arrival || a.departure || "99").localeCompare(b.arrival || b.departure || "99"));
    const summary = trains.length+(trains.length === 1 ? " Train" : " Trains")+" scheduled at "+label;
    return {success:true,data:{summary,station,totalTrains:trains.length,trains}};
}

function journeyDate(date) {
    const today = istDate();
    date ??= today;
    const time = Date.parse(date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(time) ||
        new Date(time).toISOString().slice(0,10) !== date || Math.abs(time-Date.parse(today)) > 86400000)
        throw new ApiError("INVALID_DATE");
    return new Date(time).toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"}).replaceAll(" ","-");
}

function parse(html) {
    const $ = load(html);
    const rows = $("tr.w3-round > td").toArray().map(cell=>{
        const spans = $(cell).children("span");
        const trainNo = spans.first().find("b").first().text().trim();
        const trainName = spans.first().text().trim().slice(trainNo.length).trim();
        const route = spans.eq(1).text().trim().match(/^(.+)\s+\((\w+)\)\s*-\s*(.+)\s+\((\w+)\)$/);
        if (!route || !trainNo || !trainName) throw new ApiError("SERVICE_UNAVAILABLE");
        const [,sourceName,source,destinationName,destination] = route;
        const [trainType,classes="",runningDays=""] = spans.eq(2).text().split("|").map(s=>s.trim());
        const times = $(cell).find("div span b");
        const time = i=>times.eq(i).text().match(/\d\d:\d\d/)?.[0] ?? "";
        return {trainNo,trainName,source,sourceName,destination,destinationName,trainType,classes,runningDays,
            arrival:time(0),departure:time(1)};
    });
    return {rows,empty:/no trains found|invalid station/i.test($("body").text()),header:$("th").text().replace(/\s+/g," ").trim()};
}

async function cached(input,{date,signal,provider,databaseFile,entry}) {
    if (typeof input !== "string" || !/^[A-Za-z][A-Za-z0-9]{0,4}$/.test(input)) throw new ApiError("INVALID_STATION_CODE");
    const station = input.toUpperCase();
    const key = provider.toLowerCase();
    const weekly = key === "etrain" || key === "confirmtkt";
    if (key !== "ntes" && !boards.has(key)) throw new ApiError("BAD_REQUEST");
    if (weekly && date != null) throw new ApiError("INVALID_DATE");
    const today = istDate();
    if (!weekly) date ??= today;
    if (key === "railtribe" && date < today) throw new ApiError("INVALID_DATE");
    const day = weekly ? "weekly schedule" : journeyDate(date);
    const identity = [key,station,date ?? "weekly"];
    signal?.throwIfAborted();
    const stored = database.read(databaseFile,identity);
    if (stored) {
        if (entry) entry.source = "local";
        return stored;
    }
    const result = await live(station,key,signal,date,day);
    database.write(databaseFile,identity,result);
    return result;
}

async function live(station,key,signal,date,day) {
    if (key !== "ntes") {
        const board = boards.get(key);
        const trains = await board(station,signal,date);
        if (!trains.length) throw new ApiError("SERVICE_UNAVAILABLE");
        return response(station,station+" · "+day,trains);
    }
    const read = async lan=>parse(await form({opt:"TrainsAtStation",subOpt:"tas"},
        {lan,jFromStationInput:station,trainStartDate:day},{signal}));
    const {rows,header,empty} = await read("en");
    const match = header.match(/(\d+) Trains? scheduled at (\w+)\s*-\s*(.+?) on (\S+)/i);
    if (!match && !rows.length && empty) throw new ApiError("STATION_NOT_FOUND");
    if (!match || match[2] !== station || match[4] !== day || Number(match[1]) !== rows.length ||
        rows.some(r=>!r.arrival && !r.departure)) throw new ApiError("SERVICE_UNAVAILABLE");
    const hindi = new Map();
    try {
        for (const row of (await read("hi")).rows) hindi.set(row.trainNo,row);
    } catch (error) {
        if (signal?.aborted) throw error;
        // Translation is optional when the English timetable is complete.
    }
    const trains = rows.map(row=>{
        const hi = hindi.get(row.trainNo);
        return {...row,trainNameHindi:hi?.trainName ?? "",sourceNameHindi:hi?.sourceName ?? "",
            destinationNameHindi:hi?.destinationName ?? "",platformNumber:""};
    });
    return response(station,station+" - "+match[3]+" on "+day,trains);
};

const ntesEnabled = require("../../../common/ntes-enabled");
const datedProviders = [...(ntesEnabled ? ["NTES"] : []),"RailTribe"];
const weeklyProviders = ["eTrain","ConfirmTKT"];
const providers = [...datedProviders,...weeklyProviders];

function merge(base,others) {
    for (const result of others) {
        // A train can call twice. Keep provider order when matching compatible times.
        const byNumber = Map.groupBy(result.data.trains, train => train.trainNo);
        for (const row of base.data.trains) {
            const match = byNumber.get(row.trainNo)?.find(candidate =>
                ((row.arrival && row.arrival === candidate.arrival) ||
                 (row.departure && row.departure === candidate.departure)) &&
                ["arrival","departure","source","destination"].every(key=>
                    !row[key] || !candidate[key] || row[key] === candidate[key]));
            if (match) for (const key of fields) row[key] ??= match[key];
        }
    }
    return base;
}

module.exports = async function timetable(input,{date,signal,provider=providers[0],providerLog=[],databaseFile}={}) {
    const mode = provider.toLowerCase();
    if (mode==="ntes" && !ntesEnabled) throw new ApiError("SERVICE_UNAVAILABLE");
    if (!["sequential","consensus"].includes(mode)) return cached(input,{date,signal,provider,databaseFile});
    if (typeof input !== "string" || !/^[A-Za-z][A-Za-z0-9]{0,4}$/.test(input)) throw new ApiError("INVALID_STATION_CODE");
    journeyDate(date);
    const today = istDate();
    const dated = date && date < today ? datedProviders.filter(name=>name==="NTES") : datedProviders;
    if (!dated.length) throw new ApiError("INVALID_DATE");
    const attempt = async name=>{
        const start = performance.now();
        const entry = {provider:name,source:"live",status:200};
        providerLog.push(entry);
        try {
            return await cached(input,{databaseFile,entry,provider:name,signal,date:dated.includes(name)?date:undefined});
        } catch (error) {
            entry.status = error.status || 503;
            throw error;
        } finally {
            entry.duration = performance.now()-start;
        }
    };
    if (mode === "sequential") {
        let failure;
        for (const name of date ? dated : providers) {
            signal?.throwIfAborted();
            try { return await attempt(name); }
            catch (error) { failure ??= error; }
        }
        throw failure;
    }
    // Weekly boards can fill missing fields but cannot establish service on a date.
    const results = await Promise.allSettled([...dated,...weeklyProviders].map(attempt));
    signal?.throwIfAborted();
    const base = results.slice(0,dated.length).find(r=>r.status==="fulfilled");
    if (!base) throw results[0].reason;
    const board=merge(base.value,results.filter(r=>r!==base && r.status==="fulfilled").map(r=>r.value));
    return require("../../../common/trains/consensus").supplementBoard(board,databaseFile);
};
module.exports.providers = providers;
