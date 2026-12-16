"use strict";
const {DatabaseSync}=require("node:sqlite");
const {existsSync}=require("node:fs");
const {file}=require("./database");

function setup(db) {
    // Older scanners have no completion marker. Wait for their last retry as well.
    db.exec(`CREATE TABLE IF NOT EXISTS exception_runs(start_date TEXT PRIMARY KEY,finished_at TEXT);
        CREATE TABLE IF NOT EXISTS retained_dates(start_date TEXT PRIMARY KEY);
        CREATE VIEW IF NOT EXISTS published_exception_dates AS
        WITH finished AS (
            SELECT start_date FROM exception_runs WHERE finished_at IS NOT NULL
            UNION ALL
            SELECT s.start_date FROM scan s
            WHERE NOT EXISTS (SELECT 1 FROM exception_runs r WHERE r.start_date=s.start_date)
            GROUP BY s.start_date
            HAVING sum(CASE WHEN state='pending' OR (state='failed' AND attempts<3) THEN 1 ELSE 0 END)=0
        ), days AS (
            SELECT start_date FROM retained_dates
            UNION SELECT start_date FROM finished
            UNION SELECT date(start_date,'+1 day') FROM finished
            UNION SELECT date(start_date,'+2 days') FROM finished
        )
        SELECT start_date FROM days d WHERE EXISTS
            (SELECT 1 FROM normalized_status n WHERE n.start_date=d.start_date)`);
}

function prune(db,today) {
    const cutoff=db.prepare("SELECT date(?,'-30 days') AS day").get(today).day;
    db.exec("BEGIN IMMEDIATE");
    try {
        // A finished three-day window may still cover retained dates after its first day expires.
        db.prepare(`INSERT OR IGNORE INTO retained_dates
            SELECT start_date FROM published_exception_dates
            WHERE start_date BETWEEN ? AND date(?,'+1 day')`).run(cutoff,cutoff);
        for (const table of ["normalized_status","train_status","scan","exception_runs","retained_dates"]) {
            db.prepare("DELETE FROM "+table+" WHERE start_date < ?").run(cutoff);
        }
        db.exec("COMMIT");
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}

function maintain(today,path=file) {
    if (!existsSync(path)) return;
    const db=new DatabaseSync(path);
    try {
        db.exec("PRAGMA busy_timeout=5000");
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='normalized_status'").get()) return;
        setup(db);
        prune(db,today);
    } finally { db.close(); }
}

module.exports={setup,prune,maintain};
