"use strict";

const { DatabaseSync } = require("node:sqlite");
const { existsSync } = require("node:fs");
const { join } = require("node:path");

const defaultFile = join(__dirname,"../../../database/station-amenities.sqlite");

function readDirectory(file = defaultFile, lookup) {
    if (!existsSync(file)) return [];
    const db = new DatabaseSync(file, {readOnly:true});
    try {
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='station_directory'").get()) return [];
        return lookup(db);
    } finally {
        db.close();
    }
}

function byCode(code, file) {
    return readDirectory(file, db => db.prepare(`
        SELECT code AS stationCode, trim(name) AS stationName
        FROM station_directory WHERE code = ? AND trim(name) <> ''
    `).all(code).map(row => ({...row})));
}

function search(query, count, file, includeCodes = true) {
    return readDirectory(file, db => db.prepare(`
        SELECT code AS stationCode, trim(name) AS stationName
        FROM station_directory
        WHERE trim(name) <> '' AND code <> ''
          AND (($codes AND instr(upper(code), $q) = 1) OR instr(upper(name), $q) > 0)
        ORDER BY CASE
            WHEN $codes AND upper(code) = $q THEN 0
            WHEN upper(name) = $q THEN 1
            WHEN $codes AND instr(upper(code), $q) = 1 THEN 2
            WHEN instr(upper(name), $q) = 1 THEN 3
            ELSE 4 END, name COLLATE NOCASE, code
        LIMIT $limit
    `).all({$q:query, $limit:count, $codes:Number(includeCodes)}).map(row => ({...row})));
}

function codes(file) {
    return readDirectory(file, db => db.prepare(`
        SELECT DISTINCT upper(trim(code)) code FROM station_directory
        WHERE trim(code) <> '' ORDER BY code
    `).all().map(row=>row.code));
}

module.exports = { byCode, search, codes };
