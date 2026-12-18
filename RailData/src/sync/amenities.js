"use strict";

const {DatabaseSync} = require("node:sqlite");
const {mkdirSync} = require("node:fs");
const {join} = require("node:path");
const {setTimeout:pause} = require("node:timers/promises");
const fetchData = require("../common/fetch");
const {batch} = require("../common/provider/RailDrishti/amenities");
const report = require("../common/provider/IRPSM/amenities");
const reservations = require("../common/provider/ZonalRailways/reservations");
const normalize = require("../api/v1/station-amenities/normalize");

function directory(text) {
    const entries = text.match(/StationsData="([^"]+)"/)?.[1].split(",") ?? [];
    const stations = new Map();
    for (let i=0;i<entries.length;i+=2) {
        const code = entries[i], name = entries[i+1]?.trim();
        if (code === "Stn Code") break;
        if (/^[A-Z][A-Z0-9]{0,4}$/.test(code) && name && !/^\d+$/.test(name) && !stations.has(code)) stations.set(code,name);
    }
    return stations;
}

function ntesDirectory(text) {
    const list = JSON.parse(text.slice(text.indexOf("["),text.lastIndexOf("]")+1));
    return new Map(list.filter(s=>/^[A-Z][A-Z0-9]{0,4}$/.test(s.code) && s.name?.trim())
        .map(s=>[s.code,s.name.trim()]));
}

async function updateDirectory(db) {
    const [eRail,ntes] = await Promise.all([
        fetchData("https://erail.in/js/cmp/stations.js",{responseType:"text"}).then(directory),
        fetchData("https://enquiry.indianrail.gov.in/mntes/javascripts/station_data.js",{responseType:"text"}).then(ntesDirectory)
    ]);
    if (eRail.size < 7000 || ntes.size < 7000) throw Error("Incomplete station list");
    const insert = db.prepare("INSERT OR REPLACE INTO station_directory VALUES(?,?)");
    db.exec("BEGIN IMMEDIATE");
    try {
        for (const [code,name] of new Map([...eRail,...ntes])) insert.run(code,name);
        db.exec("COMMIT");
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}

function createView(db) {
    db.exec("CREATE TABLE IF NOT EXISTS station_categories(code TEXT PRIMARY KEY,year TEXT,category TEXT)");
    // -> preserves JSON booleans and strings. Treat JSON null as a gap.
    const values = normalize.fields.map(field=>{
        const args = ["r","p","z"].map(alias=>"nullif("+alias+".payload -> '$."+field+"','null')");
        if (field==="stationCategory") args.push("json_quote(c.category)");
        return "'"+field+"',json(coalesce("+args.join(",")+"))";
    });
    db.exec("CREATE VIEW IF NOT EXISTS station_amenities_latest AS SELECT d.code,d.name,"+
        "c.year AS category_reference_year,r.fetched AS raildrishti_at,p.fetched AS irpsm_at,z.fetched AS zonal_at,"+
        "json_object("+values.join(",")+") AS payload FROM station_directory d "+
        "LEFT JOIN raildrishti_amenities r USING(code) LEFT JOIN irpsm_amenities p USING(code) "+
        "LEFT JOIN zonal_amenities z USING(code) LEFT JOIN station_categories c USING(code) "+
        "WHERE coalesce(r.fetched,p.fetched,z.fetched,c.category) IS NOT NULL");
}

async function sync(progress=()=>{}) {
    const folder = join(__dirname,"../../database");
    mkdirSync(folder,{recursive:true});
    const db = new DatabaseSync(join(folder,"station-amenities.sqlite"));
    db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL");
    db.exec("CREATE TABLE IF NOT EXISTS station_directory(code TEXT PRIMARY KEY,name TEXT);"+
        "CREATE TABLE IF NOT EXISTS station_sync(code TEXT,source TEXT,status TEXT,checked INTEGER,PRIMARY KEY(code,source))");
    const sources = ["raildrishti","irpsm","zonal"];
    const selected = process.argv.find(arg=>arg.startsWith("--source="))?.slice(9);
    if (selected && !sources.includes(selected)) throw new Error("Unknown station source");
    for (const key of sources) db.exec("CREATE TABLE IF NOT EXISTS "+key+"_amenities(code TEXT PRIMARY KEY,fetched INTEGER,payload TEXT)");
    createView(db);
    if (!db.prepare("SELECT 1 FROM station_directory LIMIT 1").get() || process.argv.includes("--refresh")) {
        await updateDirectory(db);
    }
    if (!selected && (!db.prepare("SELECT 1 FROM station_categories LIMIT 1").get() || process.argv.includes("--refresh"))) {
        try { await require("../common/provider/ZonalRailways/categories").importCategories(db); }
        catch { console.warn("Category report unavailable"); }
    }
    const retryEmpty = process.argv.includes("--retry-empty");
    const stations = db.prepare(retryEmpty
        ? "SELECT DISTINCT d.code FROM station_directory d JOIN station_sync s USING(code) "+
          "LEFT JOIN station_amenities_latest l USING(code) WHERE l.code IS NULL AND s.status IN ('timeout','23.0')"
        : "SELECT code FROM station_directory ORDER BY name").all().map(row=>row.code);
    console.log("Directory:",stations.length);
    const mark = db.prepare("INSERT OR REPLACE INTO station_sync VALUES(?,?,?,?)");
    const cutoff = Date.now()-86400000;
    let processed=0,total=0,errorsSeen=0;
    async function run(source,size,workers,lookup) {
        if (selected && source!==selected) return;
        const completed = new Set(db.prepare("SELECT code FROM "+source+"_amenities WHERE fetched > ? UNION SELECT code FROM station_sync WHERE source=? AND checked>? AND status='missing'").all(cutoff,source,cutoff).map(r=>r.code));
        const queue = stations.filter(c=>!completed.has(c));
        if (source==="irpsm") {
            const prior = new Set(db.prepare("SELECT code FROM station_sync WHERE source=?").all(source).map(row=>row.code));
            const populated = new Set(db.prepare("SELECT code FROM station_amenities_latest").all().map(r=>r.code));
            const priority = code=>Number(populated.has(code))*2+Number(prior.has(code));
            queue.sort((a,b)=>priority(a)-priority(b));
        }
        total+=queue.length;
        progress(processed,total,errorsSeen);
        const save = db.prepare("INSERT OR REPLACE INTO "+source+"_amenities VALUES(?,?,?)");
        let position=0,done=0,found=0,failed=0,stopped=false,consecutive=0,backoffUntil=0,pauses=0;
        async function worker() {

            while (!stopped && position<queue.length) {
                if (Date.now()<backoffUntil) {
                    await pause(backoffUntil-Date.now());
                    continue;
                }
                const codes = queue.slice(position,position+size);
                position+=size;
                let rows;
                try { rows = await lookup(codes); }
                catch (error) { rows = codes.map(code=>({code,error})); }
                let errors=0,transient=0;
                for (const {code,data,error} of rows) {
                    let status="missing";
                    if (error && error.code !== "STATION_NOT_FOUND") {
                        status = error.status === 429 ? "RATE_LIMITED" : error.name === "TimeoutError" ? "timeout" : error.code || error.name;
                        errors++;
                        if (status!=="SERVICE_UNAVAILABLE") transient++;
                        if (status === "RATE_LIMITED" || error.status === 403) stopped=true;
                    } else if (data && Object.values(data).some(v=>v!=null)) {
                        try {
                            const result = normalize(data);
                            save.run(code,Date.now(),JSON.stringify(result.data));
                            status="ok";
                            found++;
                        } catch (e) {
                            if (e.code !== "SERVICE_UNAVAILABLE") throw e;
                        }
                    }
                    mark.run(code,source,status,Date.now());
                }
                failed+=errors;
                done+=rows.length;
                processed+=rows.length;
                errorsSeen+=errors;
                if (processed%10===0 || done===queue.length) progress(processed-errorsSeen,total,errorsSeen);
                consecutive = transient===rows.length ? consecutive+1 : 0;
                if (done%250===0 || done===queue.length || stopped) console.log(source,{done,found,failed});
                if (consecutive>=12) {
                    consecutive=0;
                    if (++pauses>=3) stopped=true;
                    else backoffUntil=Date.now()+60000;
                } else if (!errors) pauses=0;
                if (source!=="zonal") await pause(transient?1000:300);
            }
        }
        await Promise.all(Array.from({length:workers},worker));
        if (stopped) {
            console.error("Paused after repeated failures or rate limit:",source,done);
            return;
        }
    }
    try {
        const jobs = [
            run("raildrishti",10,2,codes=>batch(codes,{timeoutMs:30000})),
            run("irpsm",1,retryEmpty?1:3,async ([code])=>[{code,data:await report(code,{timeoutMs:retryEmpty?9000:4500})}]),
            run("zonal",1,1,async ([code])=>[{code,data:await reservations(code)}])
        ];
        for (const result of await Promise.allSettled(jobs)) if (result.status==="rejected") throw result.reason;
        progress(processed-errorsSeen,total,errorsSeen);
        return {failed:errorsSeen+total-processed};
    } finally { db.close(); }
}
module.exports = {sync,directory,ntesDirectory,updateDirectory,createView};
if (require.main===module) require("../refresh").cli("amenities").catch(error=>{console.error(error.message);process.exitCode=1;});
