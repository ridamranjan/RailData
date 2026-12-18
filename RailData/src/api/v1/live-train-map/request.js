"use strict";
const {DatabaseSync}=require("node:sqlite");
const {existsSync}=require("node:fs");
const {join,dirname}=require("node:path");
const {stationReader}=require("../../../common/stations/database");
const {profiles}=require("../../../common/stations/profiles");
const provider=require("../../../common/provider/RailJournal/map");

function normalize(raw,file=join(__dirname,"../../../../database/train-information.sqlite")) {
    const directory=profiles(file);
    const stationFile=join(dirname(file),"station-amenities.sqlite");
    const stations=new Map();
    let reader;
    function station(code,lat,lon) {
        if (!code || !/^[A-Z0-9]{1,6}$/.test(code)) return null;
        if (!stations.has(code)) {
            const profile=directory.get(code);
            let extra;
            if (profile?.lat == null && file !== ":memory:") {
                reader ??= stationReader(stationFile);
                extra = reader.get(code, profile);
            }
            stations.set(code,{code,name:profile?.stationName || extra?.stationName || code,
                lat:profile?.lat ?? extra?.lat ?? null,lon:profile?.lon ?? extra?.lon ?? null});
        }
        const s=stations.get(code);
        if (s.lat==null && Number.isFinite(lat) && Number.isFinite(lon) && lat>=6 && lat<=38 && lon>=67 && lon<=98)
            return {...s,lat,lon};
        return s;
    }
    let db;
    const trains=new Map();
    try {
        if (existsSync(file) && Array.isArray(raw?.data)) {
            db=new DatabaseSync(file,{readOnly:true});
            db.exec("PRAGMA busy_timeout=500");
            const numbers=JSON.stringify(raw.data.map(t=>t?.train_no));
            const rows=db.prepare(`SELECT train_no,train_name,train_type FROM train_directory
                WHERE train_no IN (SELECT value FROM json_each(?))
                ORDER BY train_type IS NULL,provider='NTES' DESC,updated_at DESC`).all(numbers);
            for (const row of rows) if (!trains.has(row.train_no)) trains.set(row.train_no,row);
        }
    } catch (error) {
        if (error.code!=="ERR_SQLITE_ERROR") throw error;
    } finally {db?.close();}
    try {
        return provider.parse(raw,station,no=>trains.get(no));
    } finally {
        reader?.close();
    }
}

function create(file,lookup=provider.lookup,now=Date.now) {
    return require("./sync")(file,async()=>normalize(await lookup(),file),now);
}
module.exports={create,normalize};
