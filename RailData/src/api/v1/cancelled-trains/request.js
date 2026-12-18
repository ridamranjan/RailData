"use strict";
const { istDate } = require("../../../common/time");
const {DatabaseSync} = require("node:sqlite");
const {existsSync} = require("node:fs");
const {file} = require("./database");
const {ApiError} = require("../../../common/error");

const groups = new Map([["fully_cancelled","fullyCancelled"],["partially_cancelled","partiallyCancelled"],
    ["diverted","diverted"],["rescheduled","rescheduled"]]);

module.exports = function report({date=istDate(),databaseFile=file}={}) {
    const time = Date.parse(date);
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(time) || new Date(time).toISOString().slice(0,10)!==date)
        throw new ApiError("INVALID_DATE");
    if (!existsSync(databaseFile)) throw new ApiError("NOT_FOUND");
    const db = new DatabaseSync(databaseFile,{readOnly:true});
    try {
        db.exec("PRAGMA busy_timeout=5000; BEGIN");
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='normalized_status'").get()) throw new ApiError("NOT_FOUND");
        if (!db.prepare("SELECT 1 FROM published_exception_dates WHERE start_date=?").get(date)) throw new ApiError("NOT_FOUND");
        const journeyDate = date.split("-").reverse().join("-");
        const stats = db.prepare("SELECT count(*) saved, max(checked_at) scannedAt FROM train_status WHERE start_date=?").get(date);
        if (!stats.saved) throw new ApiError("NOT_FOUND");
        const coverage = db.prepare("SELECT count(DISTINCT s.train_no) candidates,count(DISTINCT CASE WHEN state='failed' AND t.train_no IS NULL THEN s.train_no END) failed FROM scan s LEFT JOIN train_status t ON t.train_no=s.train_no AND t.start_date=? WHERE s.start_date BETWEEN date(?,'-2 days') AND ?").get(date,date,date);
        const data = {}, summary = {total:0};
        for (const key of groups.values()) data[key+"Trains"]=[];
        const records = db.prepare("SELECT payload FROM normalized_status WHERE start_date=? ORDER BY train_no");
        let checked=0;
        for (const {payload} of records.iterate(date)) {
            checked++;
            if (payload==="[]") continue;
            const seen = new Set();
            for (const row of JSON.parse(payload)) {
                if (seen.has(row.status)) continue;
                seen.add(row.status);
                if (row.status==="fully_cancelled") row.cancelledSegment ??= "Full";
                for (const key of ["trainType","sourceUpdatedAt","reason","cancelledSegment"]) {
                    if (row[key]==null || (typeof row[key]==="string" && !row[key].trim())) delete row[key];
                }
                data[groups.get(row.status)+"Trains"].push(row);
            }
            if (seen.size) summary.total++;
        }
        for (const key of groups.values()) summary[key]=data[key+"Trains"].length;
        summary.journeyDates=[journeyDate];
        const totalCandidates=Math.max(stats.saved,coverage.candidates);
        return {success:true,summary,data,scan:{journeyDate,scannedAt:stats.scannedAt,checked,
            totalCandidates,failed:coverage.failed,trainDataUpdatedAtIST:null,
            complete:checked===totalCandidates && !coverage.failed}};
    } finally { db.close(); }
};
