"use strict";

const { DatabaseSync } = require("node:sqlite");
const { existsSync } = require("node:fs");
const { join } = require("node:path");

const {profiles,details}=require("./profiles");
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
    const profile=details(code,file);
    const name=directoryName(code,file)[0]?.stationName || profile.stationName;
    if (!name) return [];
    const location=readDirectory(file,db=>{
        const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name);
        if (!tables.includes("station_locations")) return [];
        if (tables.includes("station_location_review") && db.prepare("SELECT 1 FROM station_location_review WHERE code=?").get(code)) return [];
        return db.prepare("SELECT latitude,longitude FROM station_locations WHERE code=?").all(code);
    })[0];
    const valid=location && location.latitude>=6 && location.latitude<=38 && location.longitude>=67 && location.longitude<=98;
    return [{...profile,stationName:name,lat:valid ? location.latitude : null,lon:valid ? location.longitude : null}];
}

function directoryName(code,file) {
    return readDirectory(file, db => db.prepare(`
        SELECT code AS stationCode, trim(name) AS stationName
        FROM station_directory WHERE code = ? AND trim(name) <> ''
    `).all(code).map(row => ({...row})));
}

function search(query, count, file, includeCodes = true) {
    const rows=profiles(file);
    const matches=new Map(directorySearch(query,count,file,includeCodes).map(r=>[r.stationCode,r.stationName]));
    for (const [code,p] of rows) {
        if (!matches.has(code) && p.stationName && ((includeCodes && code.startsWith(query)) || p.stationName.toUpperCase().includes(query)))
            matches.set(code,p.stationName);
    }
    function rank([code,name]) {
        if (includeCodes && code===query) return 0;
        if (name.toUpperCase()===query) return 1;
        if (includeCodes && code.startsWith(query)) return 2;
        return name.toUpperCase().startsWith(query) ? 3 : 4;
    }
    return [...matches].sort((a,b)=>rank(a)-rank(b) || a[1].toUpperCase().localeCompare(b[1].toUpperCase()) || a[0].localeCompare(b[0]))
        .slice(0,count).map(([stationCode,stationName])=>{
            const p=rows.get(stationCode);
            return {stationCode,stationName,state:p?.state??null,district:p?.district??null,railway:p?.railway??null};
        });
}

function directorySearch(query,count,file,includeCodes) {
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

module.exports = { defaultFile, byCode, search, codes };
