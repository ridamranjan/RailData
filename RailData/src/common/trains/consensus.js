"use strict";

const {DatabaseSync}=require("node:sqlite");
const {existsSync}=require("node:fs");
const {join,dirname,basename}=require("node:path");
const { parseStoredSchedule } = require("./normalize");
const combine=require("./combine");
const file=join(__dirname,"../../../database/train-information.sqlite");
const priority=["NTES","RailYatri","ConfirmTKT","eRail","IndianRailways"];

function filename(source=file) {
    if (source===":memory:") return source;
    return join(dirname(source),basename(source)==="train-information.sqlite"
        ? "train-consensus.sqlite" : basename(source)+".consensus.sqlite");
}

// Provider writes, change history and the stop index share one transaction.
function attach(db,source,write=false) {
    const path=filename(source);
    if (!write && !existsSync(path)) return false;
    db.prepare("ATTACH DATABASE ? AS consensus").run(path);
    if (write) db.exec(`
        CREATE TABLE IF NOT EXISTS consensus.schedules(
            train_no TEXT PRIMARY KEY, payload TEXT NOT NULL, sources TEXT NOT NULL,
            fetched_at TEXT NOT NULL, running_days TEXT, train_type TEXT,
            source_departure TEXT, travel_minutes INTEGER
        );
        CREATE TABLE IF NOT EXISTS consensus.stops(
            code TEXT,train_no TEXT,PRIMARY KEY(code,train_no)
        ) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS consensus.stop_train ON stops(train_no);
        CREATE TABLE IF NOT EXISTS consensus.history(
            id INTEGER PRIMARY KEY,train_no TEXT,provider TEXT,fetched_at TEXT,
            replaced_at TEXT,payload TEXT
        );
        CREATE INDEX IF NOT EXISTS consensus.history_train ON history(train_no,provider);
        CREATE INDEX IF NOT EXISTS by_provider_train ON provider_schedules(train_no);
    `);
    return true;
}

function archive(db,number,provider,old,current) {
    if (!old || old.payload===current) return;
    db.prepare("INSERT INTO consensus.history(train_no,provider,fetched_at,replaced_at,payload) VALUES(?,?,?,?,?)")
        .run(number,provider,old.fetched_at,new Date().toISOString(),old.payload);
}

function providerRows(db,number) {
    const rows=[];
    for (const row of db.prepare("SELECT * FROM provider_schedules WHERE train_no=?").iterate(number)) {
        const data = parseStoredSchedule(row.schedule, number);
        if (data) rows.push({ provider: row.provider, data, fetchedAt: row.fetched_at });
    }
    return rows.sort((a,b)=>priority.indexOf(a.provider)-priority.indexOf(b.provider));
}

function comparison(number,source=file) {
    if (!existsSync(source) || !existsSync(filename(source))) return null;
    const db=new DatabaseSync(source,{readOnly:true});
    try {
        db.exec("PRAGMA busy_timeout=5000");
        const rows=providerRows(db,number);
        return rows.length ? combine(rows,true) : null;
    } finally { db.close(); }
}

function update(db,number) {
    const rows=providerRows(db,number);
    if (!rows.length) return false;
    const result=combine(rows);
    const {route,trainInfo:info}=result.data;
    const payload=JSON.stringify({success:true,data:result.data});
    const old=db.prepare("SELECT payload,fetched_at FROM consensus.schedules WHERE train_no=?").get(number);
    archive(db,number,"Consensus",old,payload);
    const [hours,minutes]=info.travel_time.split(" ")[0].split(":").map(Number);
    db.prepare("INSERT OR REPLACE INTO consensus.schedules VALUES(?,?,?,?,?,?,?,?)")
        .run(number,payload,JSON.stringify(result.comparison.sources),rows.map(r=>r.fetchedAt).sort().at(-1),
            info.running_days,info.type,info.from_time,hours*60+minutes);
    if (old?.payload!==payload) {
        db.prepare("DELETE FROM consensus.stops WHERE train_no=?").run(number);
        const insert=db.prepare("INSERT OR IGNORE INTO consensus.stops VALUES(?,?)");
        for (const stop of route) insert.run(stop.stnCode,number);
    }
    return true;
}

function rebuild(source=file) {
    if (!existsSync(source)) return 0;
    const db=new DatabaseSync(source);
    let count=0;
    try {
        db.exec("PRAGMA busy_timeout=5000");
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='provider_schedules'").get()) return 0;
        attach(db,source,true);
        const numbers=db.prepare("SELECT DISTINCT train_no FROM provider_schedules").all();
        for (let i=0;i<numbers.length;i+=100) {
            db.exec("BEGIN IMMEDIATE");
            for (const row of numbers.slice(i,i+100)) if (update(db,row.train_no)) count++;
            db.exec("COMMIT");
        }
        return count;
    } finally { db.close(); }
}

function read(number,source) {
    const path=filename(source);
    if (!existsSync(path)) return null;
    const db=new DatabaseSync(path,{readOnly:true});
    try {
        db.exec("PRAGMA busy_timeout=5000");
        const row=db.prepare("SELECT payload FROM schedules WHERE train_no=?").get(number);
        return row ? JSON.parse(row.payload) : null;
    } finally { db.close(); }
}

// Resolve a board in one read snapshot, independent of row order and repeated train numbers.
function readMany(numbers,source) {
    const results=new Map();
    const path=filename(source);
    if (!numbers.size || !existsSync(path)) return results;
    const db=new DatabaseSync(path,{readOnly:true});
    try {
        db.exec("PRAGMA busy_timeout=5000");
        const query=db.prepare(`SELECT train_no,payload FROM schedules
            WHERE train_no IN (SELECT value FROM json_each(?))`);
        for (const row of query.iterate(JSON.stringify([...numbers]))) {
            results.set(row.train_no,JSON.parse(row.payload));
        }
        return results;
    } finally { db.close(); }
}

function supplementBoard(board,source) {
    if (source!==undefined && typeof source!=="string") return board;
    const path=filename(source);
    if (!existsSync(path)) return board;
    const db=new DatabaseSync(path,{readOnly:true});
    try {
        db.exec("PRAGMA busy_timeout=3000");
        const lookup=db.prepare("SELECT payload FROM schedules WHERE train_no=?");
        for (const train of board.data.trains) {
            if (train.classes && train.trainType) continue;
            const row=lookup.get(train.trainNo);
            if (!row) continue;
            const {trainInfo,route}=JSON.parse(row.payload).data;
            if (train.source!==trainInfo.from_stn_code || train.destination!==trainInfo.to_stn_code ||
                !route.some(stop=>stop.stnCode===board.data.station &&
                    (!train.arrival || train.arrival===stop.arrival) &&
                    (!train.departure || train.departure===stop.departure))) continue;
            if (!train.classes && trainInfo.classes.length) train.classes=trainInfo.classes.join(",");
            if (!train.trainType && trainInfo.type) train.trainType=trainInfo.type;
        }
        return board;
    } finally { db.close(); }
}

module.exports={attach,archive,update,rebuild,read,readMany,comparison,filename,supplementBoard};
if (require.main===module) console.log("Consensus schedules indexed:",rebuild());
