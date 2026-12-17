"use strict";

const {DatabaseSync} = require("node:sqlite");
const {existsSync} = require("node:fs");
const {join} = require("node:path");
const {ApiError} = require("../../../common/error");

const file = join(__dirname,"../../../../database/train-history.sqlite");

function* journeys(trainNo,databaseFile=file) {
    if (!existsSync(databaseFile)) throw new ApiError("NOT_FOUND");
    const db = new DatabaseSync(databaseFile,{readOnly:true});
    try {
        db.exec("PRAGMA busy_timeout=5000");
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='train_history'").get())
            throw new ApiError("NOT_FOUND");
        const rows = db.prepare(`SELECT journey_date,payload FROM train_history
            WHERE train_no=? ORDER BY journey_date DESC`);
        for (const row of rows.iterate(trainNo)) {
            let run;
            try { run=JSON.parse(row.payload); } catch { continue; }
            if (run?.trainNo===trainNo && run.journeyDate===row.journey_date &&
                Array.isArray(run.stations) && run.stations.length &&
                run.stations.every(s=>typeof s?.stationCode==="string" && s.stationCode.trim())) yield run;
        }
    } finally {
        db.close();
    }
}

module.exports = {file,journeys};
