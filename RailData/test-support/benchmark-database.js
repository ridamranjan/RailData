"use strict";

// Run manually against existing local snapshots. No server, migrations or background jobs.
const { DatabaseSync } = require("node:sqlite");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const board = require("../src/api/v1/live-station/response"),
    timeline = require("../src/api/v1/live-train-status/timeline");
const { parseStoredSchedule } = require("../src/common/trains/normalize");

function run(db, c, a) {
    console.log("Workload, median/min/max ms, total CPU ms, output digest");
    const rows = c
        .prepare(
            "SELECT payload FROM schedules JOIN stops USING(train_no) WHERE code='HWH' ORDER BY train_no LIMIT 80",
        )
        .all()
        .map(r => {
            const { trainInfo: t, route } = JSON.parse(r.payload).data,
                s = route.find(s => s.stnCode === "HWH");
            return {
                trainNo: t.train_no,
                source: t.from_stn_code,
                destination: t.to_stn_code,
                arrival: { scheduled: s.arrival },
                departure: { scheduled: s.departure },
            };
        });
    const profiles = require("../src/common/stations/profiles").profiles();
    const route = a
        .prepare("select code from station_directory order by code")
        .all()
        .filter(r => profiles.get(r.code)?.lat == null)
        .slice(0, 80)
        .map(({ code }, i) => ({ stationCode: code, distanceKm: i, pass: true }));
    console.log("Board rows", rows.length, "timeline stops", route.length);
    if (!rows.length || !route.length)
        throw new Error("Both workloads require populated station and schedule data");
    function measure(name, fn, n) {
        let out = fn(),
            ts = [],
            cpu = process.cpuUsage();
        for (let i = 0; i < n; i++) {
            let t = performance.now();
            out = fn();
            ts.push(performance.now() - t);
        }
        cpu = process.cpuUsage(cpu);
        ts.sort((x, y) => x - y);
        console.log(
            name,
            ts[n >> 1].toFixed(3),
            ts[0].toFixed(3),
            ts.at(-1).toFixed(3),
            Math.round((cpu.user + cpu.system) / 1000),
            createHash("sha256").update(JSON.stringify(out)).digest("hex").slice(0, 16),
        );
    }
    measure("board", () => board({ stationCode: "HWH", stationName: "HOWRAH" }, rows, 8, 0), 21);
    measure("timeline", () => timeline({ route, current: 2, status: "running" }, "12345", "2026-12-18"), 21);
    // Measure the selection loop without running the writable sync initializer.
    const sql = "SELECT train_no,schedule FROM provider_schedules";
    function candidates(sql) {
        const missing = new Set(
            db
                .prepare("SELECT DISTINCT train_no FROM train_directory ORDER BY train_no")
                .all()
                .map(r => r.train_no),
        );
        for (const row of db.prepare(sql).iterate()) {
            if (!missing.size && sql !== sorted) break;
            if (missing.has(row.train_no) && parseStoredSchedule(row.schedule, row.train_no))
                missing.delete(row.train_no);
        }
        return [...missing];
    }
    const sorted = sql + " ORDER BY fetched_at DESC,provider";
    db.exec("BEGIN");
    assert.deepEqual(candidates(sorted), candidates(sql));
    measure("sorted candidates", () => candidates(sorted), 5);
    measure("unsorted candidates", () => candidates(sql), 5);
    db.exec("COMMIT");
    console.log("Peak RSS KiB", process.resourceUsage().maxRSS);
}

const handles = [];
function open(file) {
    const db = new DatabaseSync(join(__dirname, "../database", file), { readOnly: true });
    handles.push(db);
    return db;
}
try {
    run(open("train-information.sqlite"), open("train-consensus.sqlite"), open("station-amenities.sqlite"));
} finally {
    for (const db of handles) db.close();
}
