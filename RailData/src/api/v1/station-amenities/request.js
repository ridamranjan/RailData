"use strict";

const { DatabaseSync } = require("node:sqlite");
const { mkdirSync, existsSync } = require("node:fs");
const { join, dirname } = require("node:path");
const { ApiError } = require("../../../common/error");
const amenities = require("../../../common/provider/RailDrishti/amenities");
const report = require("../../../common/provider/IRPSM/amenities");
const reservations = require("../../../common/provider/ZonalRailways/reservations");
const normalize = require("./normalize");
const snapshot = require("./database");

const defaultFile = join(__dirname,"../../../../database/station-amenities.sqlite");

function readFresh(db, table, code) {
    const row = db.prepare("SELECT * FROM " + table + " WHERE code=?").get(code);
    const age = Date.now() - row?.fetched;
    if (!(age >= 0 && age < 86400000)) return;
    try { return normalize(JSON.parse(row.payload)).data; }
    catch (error) {
        if (!(error instanceof SyntaxError || error instanceof ApiError)) throw error;
    }
}

function save(db, table, code, data) {
    db.prepare("INSERT OR REPLACE INTO " + table + " VALUES(?,?,?)").run(code,Date.now(),JSON.stringify(data));
}

async function request(code, options = {}) {
    const {provider = "RailDrishti", storedOnly = false} = options;
    code = snapshot.stationCode(code);
    if (provider.toLowerCase() !== "raildrishti") throw new ApiError("BAD_REQUEST");
    let databaseFile = options.databaseFile ?? defaultFile;
    const folder = dirname(databaseFile);
    const snapshotFile = join(folder,"station-amenities.db");
    function withCategory(result) {
        if (result?.data && result.data.stationCategory == null)
            result.data.stationCategory = require("../../../common/stations/profiles").details(code,databaseFile).category;
        return result;
    }
    const imported = snapshot.tryRead(code,snapshotFile);
    if (imported) return withCategory(imported);
    if (databaseFile === snapshotFile) databaseFile = join(folder,"station-amenities.sqlite");
    // Preserve support for explicitly supplied standalone snapshots with other names.
    if (options.databaseFile && databaseFile !== defaultFile) {
        const direct = snapshot.tryRead(code,databaseFile);
        if (direct) return withCategory(direct);
        if (direct === null) throw new ApiError("STATION_NOT_FOUND");
    }
    if (storedOnly && !existsSync(databaseFile)) throw new ApiError("STATION_NOT_FOUND");
    mkdirSync(dirname(databaseFile),{recursive:true});
    const db = new DatabaseSync(databaseFile);
    try {
        db.exec("CREATE TABLE IF NOT EXISTS raildrishti_amenities(code TEXT PRIMARY KEY, fetched INTEGER, payload TEXT)");
        db.exec("CREATE TABLE IF NOT EXISTS irpsm_amenities(code TEXT PRIMARY KEY, fetched INTEGER, payload TEXT)");
        db.exec("PRAGMA busy_timeout=5000");
        let primary = readFresh(db,"raildrishti_amenities",code);
        db.exec("CREATE TABLE IF NOT EXISTS zonal_amenities(code TEXT PRIMARY KEY, fetched INTEGER, payload TEXT)");
        const cachedReport = readFresh(db,"irpsm_amenities",code);
        const cachedZonal = readFresh(db,"zonal_amenities",code);
        const localOnly = storedOnly || (imported === null && Boolean(primary || cachedReport || cachedZonal));
        let primaryError;
        if (!primary && !localOnly) {
            try { primary = normalize(await amenities(code,options)).data; }
            catch (error) {
                options.signal?.throwIfAborted();
                primaryError = error;
            }
            if (primary) save(db,"raildrishti_amenities",code,primary);
        }
        async function supplement(table,fetchReport,saved) {
            if (saved || localOnly) return saved;
            let extra;
            try {
                const raw = await fetchReport(code,options);
                if (!raw) return;
                extra = normalize(raw).data;
            } catch {
                // Optional reports may be unavailable or have a different layout.
                options.signal?.throwIfAborted();
                return;
            }
            save(db,table,code,extra);
            return extra;
        }
        const sources = await Promise.allSettled([
            supplement("irpsm_amenities",report,cachedReport),
            supplement("zonal_amenities",reservations,cachedZonal)
        ]);
        for (const source of sources) {
            if (source.status === "rejected") throw source.reason;
            if (!primary) primary = source.value;
            else if (source.value) {
                for (const key of Object.keys(primary)) primary[key] ??= source.value[key];
            }
        }
        if (primary?.stationCategory == null && db.prepare("SELECT 1 FROM sqlite_master WHERE name='station_categories'").get()) {
            const row = db.prepare("SELECT category FROM station_categories WHERE code=?").get(code);
            if (row) primary = normalize({...primary,stationCategory:row.category}).data;
        }
        if (!primary) throw primaryError ?? new ApiError("STATION_NOT_FOUND");
        return withCategory({success:true,data:primary});
    } finally { db.close(); }
}

module.exports = request;
module.exports.providers = ["RailDrishti"];
