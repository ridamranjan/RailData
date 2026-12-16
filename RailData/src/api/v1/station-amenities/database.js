"use strict";

const { DatabaseSync } = require("node:sqlite");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { ApiError, formatError } = require("../../../common/error");
const normalize = require("./normalize");

const defaultFile = join(__dirname,"../../../../database/station-amenities.db");

function stationCode(value) {
    if (typeof value !== "string" || !/^[a-zA-Z][a-zA-Z0-9]{0,4}$/.test(value)) {
        throw new ApiError("INVALID_STATION_CODE");
    }
    return value.toUpperCase();
}

// Undefined identifies an absent file or a different schema. A missing row in
// a recognized snapshot must never cause a live lookup or a schema change.
function tryRead(code, file = defaultFile) {
    code = stationCode(code);
    if (!existsSync(file)) return undefined;
    const db = new DatabaseSync(file,{readOnly:true});
    try {
        const columns = db.prepare("PRAGMA table_info(station_amenities)").all().map(row=>row.name);
        if (!columns.includes("station_code") || !columns.includes("data")) return undefined;
        const row = db.prepare("SELECT data FROM station_amenities WHERE station_code=?").get(code);
        if (!row) return null;
        try {
            return normalize(JSON.parse(row.data));
        } catch (error) {
            if (error instanceof SyntaxError) throw new ApiError("SERVICE_UNAVAILABLE");
            throw error;
        }
    } finally { db.close(); }
}

function read(code,file) {
    const result = tryRead(code,file);
    if (result === null) throw new ApiError("STATION_NOT_FOUND");
    if (result === undefined) throw new ApiError("SERVICE_UNAVAILABLE");
    return result;
}

module.exports = {read,tryRead,stationCode};

if (require.main === module) {
    try {
        console.log(JSON.stringify(read(process.argv[2]),null,2));
    } catch (error) {
        console.error(formatError(error).message);
        process.exitCode = 1;
    }
}
