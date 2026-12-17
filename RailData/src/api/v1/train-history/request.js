"use strict";
const {DatabaseSync} = require("node:sqlite");
const {dirname} = require("node:path");
const {mkdirSync} = require("node:fs");
const {ApiError} = require("../../../common/error");
const {lookup} = require("../../../common/provider/RailYatri/history");
const {file} = require("./database");
const day = 86400000;
const iso = time=>new Date(time).toISOString().slice(0,10);

module.exports = async function history(trainNo,{date,databaseFile=file,now=Date.now(),signal,fetchRun=lookup}={}) {
    if (!/^\d{5}$/.test(trainNo) || trainNo==="00000") throw new ApiError("INVALID_TRAIN_NUMBER");
    const today = Date.parse(iso(now+330*60000));
    date ??= iso(today-2*day);
    const start = Date.parse(date);
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(start) || iso(start)!==date || start>today)
        throw new ApiError("INVALID_DATE");
    const days = (today-start)/day;
    mkdirSync(dirname(databaseFile),{recursive:true});
    const db = new DatabaseSync(databaseFile);
    try {
        db.exec(`PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS train_history(
                train_no TEXT, journey_date TEXT, payload TEXT NOT NULL,
                PRIMARY KEY(train_no,journey_date))`);
        const saved = db.prepare("SELECT payload FROM train_history WHERE train_no=? AND journey_date=?").get(trainNo,date);
        if (saved) return {success:true,data:JSON.parse(saved.payload)};
        if (days>4) throw new ApiError("NOT_FOUND");
        const data = await fetchRun(trainNo,date,days,signal);
        db.prepare("INSERT OR IGNORE INTO train_history VALUES(?,?,?)").run(trainNo,date,JSON.stringify(data));
        return {success:true,data};
    } finally {
        db.close();
    }
};
