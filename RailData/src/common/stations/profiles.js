"use strict";

const {DatabaseSync}=require("node:sqlite");
const {statSync}=require("node:fs");
const {join,dirname}=require("node:path");
const fields=["railway","railwayName","division","divisionName","state","district","city","stationType","category","engineeringSection"];
const category=/^(?:NSG[1-6]|[HS]G[1-3]|A1|[A-F])$/i;
let cache;

function clean(value) {
    // eslint-disable-next-line no-control-regex -- Profile fields must be free of C0 controls.
    if (typeof value!=="string" || /[\x00-\x1f]/.test(value)) return null;
    const s=value.trim();
    return s.length<=160 && /\p{L}/u.test(s) && /^[\p{L}\p{M}\d .,'’()/&-]+$/u.test(s)
        && !/^(?:null|none|unknown|undefined|n\/?a|nil|not available|not applicable)$/i.test(s) ? s : null;
}

function parse(code,data) {
    let raw;
    try { raw=JSON.parse(data); } catch { return null; }
    if (!/^[A-Z][A-Z0-9]{0,4}$/.test(code) || raw?.code!==code) return null;
    const profile={stationCode:code,stationName:clean(raw.name)};
    for (const key of fields) profile[key]=clean(raw[key]);
    for (const key of ["railway","division"]) {
        if (!/^[A-Z][A-Z0-9]{0,5}$/.test(profile[key] ?? "")) profile[key]=null;
    }
    if (!category.test(profile.category ?? "")) profile.category=null;
    if (category.test(profile.stationType ?? "")) profile.stationType=null;
    const {lat,lon}=raw;
    const valid=Number.isFinite(lat) && Number.isFinite(lon) && lat>=6 && lat<=38 && lon>=67 && lon<=98;
    profile.lat=valid ? lat : null;
    profile.lon=valid ? lon : null;
    return profile;
}

// Keep one immutable snapshot per active directory. SQLite can write to the WAL alone.
function profiles(databaseFile) {
    if (databaseFile===":memory:") return new Map();
    const file=join(databaseFile ? dirname(databaseFile) : join(__dirname,"../../../database"),"station-by-code.db");
    let db;
    try {
        const stat=statSync(file,{throwIfNoEntry:false});
        if (!stat) return new Map();
        const wal=statSync(file+"-wal",{throwIfNoEntry:false});
        const key=[file,stat.ino,stat.mtimeMs,stat.size,wal?.mtimeMs,wal?.size].join("|");
        if (cache?.key===key) return cache.rows;
        db=new DatabaseSync(file,{readOnly:true});
        const rows=new Map();
        for (const row of db.prepare("SELECT station_code,data FROM station_by_code").iterate()) {
            const profile=parse(row.station_code,row.data);
            if (profile) rows.set(row.station_code,Object.freeze(profile));
        }
        cache={key,rows};
        return rows;
    } catch (err) {
        if (err.code!=="ERR_SQLITE_ERROR" && !["ENOENT","EACCES"].includes(err.code)) throw err;
        return new Map();
    } finally { db?.close(); }
}

function details(code,file) {
    const row=profiles(file).get(code);
    return row ?? {stationCode:code,stationName:null,...Object.fromEntries(fields.map(k=>[k,null])),lat:null,lon:null};
}

module.exports={profiles,details};
