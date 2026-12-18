"use strict";

const {DatabaseSync}=require("node:sqlite");
const {existsSync}=require("node:fs");
const {join}=require("node:path");
const {ApiError}=require("../../../common/error");
const normalize=require("../../../common/trains/normalize");
const defaultFile=join(__dirname,"../../../../database/train-information.sqlite");
const journeys=require("../../../common/trains/journeys");

module.exports=function between(origin,destination,options={}) {
    const {databaseFile=defaultFile}=options;
    const filters=journeys.filters(origin,destination,options);
    const {from,to,via,date,weekday}=filters;
    const trains=[];
    if (existsSync(databaseFile)) {
        const db=new DatabaseSync(databaseFile,{readOnly:true});
        try {
            db.exec("PRAGMA busy_timeout=5000");
            const indexed=require("../../../common/trains/consensus").attach(db,databaseFile);
            if (indexed) {
                for (const {train} of journeys.indexed(db,filters)) trains.push(train);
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
                    const train=journeys.segment(data,from,to,via,weekday)?.train;
                    if (train) trains.push(train);
                }
            }
        } finally { db.close(); }
    }
    trains.sort((a,b)=>a.departure.localeCompare(b.departure)||a.trainNo.localeCompare(b.trainNo));
    return {success:true,data:{from,to,via,date:date??null,count:trains.length,trains}};
};
