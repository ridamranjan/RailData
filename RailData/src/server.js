"use strict";

const { createServer } = require("node:http");
const { ApiError } = require("./common/error");
const { errorResponse } = require("./common/response");
const schedules = require("./api/v1/train-information/request");
const byNumber = require("./api/v1/train-by-number/request");
const fogReport = require("./api/v1/fog-affected-trains/request");
const cancellations = require("./api/v1/cancelled-trains/request");
const stationAmenities = require("./api/v1/station-amenities/request");
const timetable = require("./api/v1/station-timetable/request");
const stationLocation = require("./api/v1/station-location-on-map/request");
const liveCoach=require("./api/v1/coach-layout/live");
const coachLayout = require("./api/v1/coach-layout/request");
const seatAvailability = require("./api/v1/seat-availability/request");
const trainFare = require("./api/v1/train-fare/request");
const liveStation = require("./api/v1/live-station/request");
const stationByCode = require("./api/v1/station-by-code/request");
const stationRoutes = require("./api/v1/station-routes/request");
const betweenStations = require("./api/v1/trains-between-stations/request");
const averageDelay = require("./api/v1/average-train-delay/request");
const liveStatus = require("./api/v1/live-train-status/request");
const trainHistory = require("./api/v1/train-history/request");
const byCategory = require("./api/v1/trains-by-category/request");
const directorySearches = new Map([
    ["station-autocomplete", require("./api/v1/station-autocomplete/request")],
    ["train-autocomplete", require("./api/v1/train-autocomplete/request")],
    ["trains-by-category", byCategory],
    ["stations-by-name", require("./api/v1/stations-by-name/request")]
]);
const byName = require("./api/v1/trains-by-name/request");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const createLogs = require("./logs");
const docs = require("./docs");

const assets = new Map([
    ["/playground/leaflet.js", ["../../node_modules/leaflet/dist/leaflet.js","text/javascript"]],
    ["/playground/leaflet.css", ["../../node_modules/leaflet/dist/leaflet.css","text/css"]],
    ["/playground/live-map.js", ["live-map.js","text/javascript"]],
    ["/refresh.js", ["refresh.js", "text/javascript"]],
    ["/session.js", ["session.js", "text/javascript"]],
    ["/health", ["../health/index.html", "text/html"]],
    ["/health/app.js", ["../health/app.js", "text/javascript"]],
    ["/health/style.css", ["../health/style.css", "text/css"]],
    ["/logs", ["../logs/index.html", "text/html"]],
    ["/logs/app.js", ["../logs/app.js", "text/javascript"]],
    ["/docs/app.js", ["../docs/app.js", "text/javascript"]],
    ["/docs/style.css", ["../docs/style.css", "text/css"]],
    ["/logo.svg", ["logo.svg", "image/svg+xml"]],
    ["/", ["index.html", "text/html"]],
    ["/playground", ["index.html", "text/html"]],
    ["/playground/", ["index.html", "text/html"]],
    ["/playground/app.js", ["app.js", "text/javascript"]],
    ["/playground/style.css", ["style.css", "text/css"]],
    ["/playground/train.svg", ["train.svg", "image/svg+xml"]]
]);
for (const slug of docs.pages.keys()) {
    for (const root of ["/docs", "/api-docs"]) {
        const path = slug ? root + "/" + slug : root;
        for (const url of [path, path + "/"]) assets.set(url, ["../docs/index.html", "text/html", slug]);
        if (slug === "train-information") {
            for (const suffix of ["/request", "/request/"]) assets.set(path + suffix, assets.get(path));
        }
    }
}

function createTrainServer({ databaseFile, refreshManager, autoMapSync=false } = {}) {
    let refresh = refreshManager;
    const pnrRequest=require("./api/v1/pnr-status/request")();
    const reservationCache=require("./common/reservation-cache")(databaseFile);
    const chartRequest=require("./api/v1/reservation-chart/request")(reservationCache);
    const logs = createLogs(databaseFile ? ":memory:" : undefined);
    const stationBoards=require("./api/v1/live-station/sync")(databaseFile);
    const nationwide=require("./api/v1/live-train-map/request").create(databaseFile);
    const coachCache=require("./api/v1/coach-layout/database")(databaseFile);
    const timetableDb = databaseFile === ":memory:" ? new (require("node:sqlite").DatabaseSync)(":memory:") : databaseFile;
    const server = createServer(async (req, res) => {
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        try {
            const path = req.url.split("?")[0];
            if (/^\/api\/v1\/pnr-status(?:\/.*)?$/.test(path)) {
                if (!/^\/api\/v1\/pnr-status\/request\/(?:IndianRailways|redBus|ConfirmTKT|eRail|MMT|RailMitra|PaytmTickets|Sequential|Consensus)$/.test(path)) {
                    res.setHeader("Cache-Control","private, no-store");
                    throw new ApiError("NOT_FOUND");
                }
                const result=await pnrRequest(req,res,controller.signal);
                return res.end(JSON.stringify(result));
            }
            if (path==="/sync/status" || path==="/sync/refresh") {
                const trigger=path==="/sync/refresh";
                if (req.method!==(trigger?"POST":"GET")) throw new ApiError("METHOD_NOT_ALLOWED");
                if (trigger && (req.headers["x-raildata-refresh"]!=="1" ||
                    (req.headers.origin && req.headers.origin!=="http://"+req.headers.host) ||
                    !/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host))) {
                    res.statusCode=403;
                    return res.end(JSON.stringify({success:false}));
                }
                refresh ??= require("./refresh").manager();
                if (trigger) {
                    stationBoards.sync();
                    for (const job of refresh.snapshot().jobs) {
                        if (!job.due) continue;
                        refresh.run(job.name)?.catch(error=>console.error(job.name,"sync failed",error.message));
                    }
                }
                res.setHeader("Cache-Control","no-store");
                const status=refresh.snapshot();
                return res.end(JSON.stringify({...status,jobs:[...status.jobs,nationwide.status(),stationBoards.status()]}));
            }
            const national=path==="/api/v1/live-train-map" || path==="/api/v1/live-train-map/";
            const match = path.match(/^\/api\/v1\/(train-information|coach-layout|live-train-status|train-history|average-train-delay|train-by-number|trains-by-name|trains-by-category|train-autocomplete|station-autocomplete|stations-by-name|live-station|station-by-code|station-location-on-map|station-timetable|station-amenities)\/(?:(request|database)\/([^/]+)\/)?([^/]+)\/?$/);
            const [, endpoint, mode, requestedProvider, value] = match ?? [];
            const coach = endpoint==="coach-layout";
            const live = endpoint==="live-train-status";
            const historical = endpoint==="train-history" || endpoint==="average-train-delay";
            const suggest = directorySearches.has(endpoint);
            const isLocation = endpoint === "station-location-on-map";
            const exactStation = endpoint === "live-station" || isLocation || endpoint === "station-by-code" || endpoint === "station-timetable";
            const isBoard = endpoint === "station-timetable";
            const boardProvider = isBoard ? requestedProvider ?? new URLSearchParams(req.url.slice(path.length)).get("provider") ?? "NTES" : null;
            if ((coach && mode!=="request" || suggest || exactStation || historical) && mode && !(isBoard && mode === "request")) throw new ApiError("NOT_FOUND");
            const provider = requestedProvider?.toLowerCase() === "fallback" ? "Seqential" : requestedProvider;
            const request = endpoint === "station-amenities" ? stationAmenities : endpoint === "trains-by-name" ? byName : endpoint === "train-by-number" ? byNumber : schedules;
            const preview = path.match(/^\/playground\/suggestions\/(train-autocomplete|station-autocomplete)\/([^/]+)$/);
            const directorySearch = directorySearches.get(preview?.[1] ?? endpoint);
            const nameComparison = path.match(/^\/playground\/comparison\/trains-by-name\/([^/]+)$/);
            const comparison = path.match(/^\/playground\/comparison\/(\d{5})$/);
            const providerLog = [];
            let usage = coach || live || historical || exactStation || suggest || request === byName ? 0 : null;
            if (match) {
                const start = performance.now();
                const safePath = "/api/v1/" + endpoint + "/" + (live ? "request/"+
                    ([...liveStatus.providers,"Sequential"].find(p=>p.toLowerCase()===(requestedProvider??"NTES").toLowerCase())??"unknown")+"/" : isBoard ? "request/" +
                    ([...timetable.providers,"Consensus","Sequential"].find(p=>p.toLowerCase()===boardProvider.toLowerCase()) ?? "unknown") + "/" : mode ? mode + "/" +
                    (coach ? liveCoach.provider(provider) ?? "unknown" : [...request.providers,"Consensus","Seqential"].find(p=>p.toLowerCase()===provider.toLowerCase()) ?? "unknown") + "/" : "") +
                    (coach && !mode ? (/^[a-z0-9]{2}(-\d\d)?$/i.test(value)?value.toUpperCase():"invalid") : exactStation || request === stationAmenities ? (/^[a-zA-Z][a-zA-Z0-9]{0,4}$/.test(value) ? value.toUpperCase() : "invalid") : suggest ? ":query" : request === byName ? ":name" : /^\d{5}$/.test(value) ? value : "invalid");
                res.once("finish", () => logs.record(safePath, res.statusCode, performance.now()-start, providerLog, usage));
            }
            const reportPath = path.replace(/\/$/,"");
            const dailyReport = reportPath==="/api/v1/fog-affected-trains" ? fogReport :
                reportPath==="/api/v1/cancelled-trains" ? cancellations : null;
            const between=path.match(/^\/api\/v1\/(trains-between-stations|station-routes)\/([^/]+)\/([^/]+)\/?$/);
            const reservation=path.match(/^\/api\/v1\/(train-fare|seat-availability)\/(?:request\/(IndianRailways|ConfirmTKT|ixigo)\/)?([^/]+)\/([^/]+)\/([^/]+)\/?$/);
            const chartPath=path.match(/^\/api\/v1\/reservation-chart\/([^/]+)\/([^/]+)\/?$/);
            if (!chartPath && !reservation && !national && !between && !dailyReport && !match && !preview && !comparison && !nameComparison && !assets.has(path) && path !== "/logs/data") throw new ApiError("NOT_FOUND");
            if (req.method !== "GET") {
                res.setHeader("Allow", "GET");
                throw new ApiError("METHOD_NOT_ALLOWED");
            }
            if (chartPath) {
                const start=performance.now();
                const valid=/^\d{5}$/.test(chartPath[1]) && /^[a-z][a-z0-9]{0,4}$/i.test(chartPath[2]);
                usage=0;
                res.once("finish",()=>logs.record(valid?path:"/api/v1/reservation-chart/invalid",res.statusCode,performance.now()-start,[],usage));
                res.setHeader("X-API-Usage","0");
                res.setHeader("Cache-Control","no-store");
                const result=await chartRequest(chartPath[1],chartPath[2],new URLSearchParams(req.url.slice(path.length)),controller.signal);
                usage=1;
                res.setHeader("X-API-Usage","1");
                return res.end(JSON.stringify(result));
            }
            if (reservation) {
                const start=performance.now();
                const [,slug,reservationProvider,number,from,to]=reservation;
                const lookup=slug==="train-fare" ? trainFare : seatAvailability;
                const safe=/^\d{5}$/.test(number) && [from,to].every(c=>/^[a-z][a-z0-9]{0,4}$/i.test(c));
                const logPath="/api/v1/"+slug+"/"+(reservationProvider?"request/"+reservationProvider+"/":"")+(safe ? [number,from.toUpperCase(),to.toUpperCase()].join("/") : "invalid");
                usage=0;
                res.once("finish",()=>logs.record(logPath,res.statusCode,performance.now()-start,[],usage));
                res.setHeader("Cache-Control","no-store");
                res.setHeader("X-API-Usage","0");
                const result=await lookup(number,from,to,new URLSearchParams(req.url.slice(path.length)),{signal:controller.signal,provider:reservationProvider,cache:reservationCache});
                usage=1;
                res.setHeader("X-API-Usage","1");
                return res.end(JSON.stringify(result));
            }
            if (national) {
                const start=performance.now();
                usage=0;
                res.once("finish",()=>logs.record("/api/v1/live-train-map",res.statusCode,performance.now()-start,[],usage));
                res.setHeader("X-API-Usage","0");
                res.setHeader("Cache-Control","no-store");
                if (new URLSearchParams(req.url.slice(path.length)).size) throw new ApiError("BAD_REQUEST");
                const result=await nationwide();
                usage=1;
                res.setHeader("X-API-Usage","1");
                return res.end(JSON.stringify(result));
            }
            if (coach) {
                res.setHeader("X-API-Usage","0");
                const params=new URLSearchParams(req.url.slice(path.length));
                if (!mode && (params.size>1 || (params.size && !params.has("seat")))) throw new ApiError("BAD_REQUEST");
                const result=mode ? await liveCoach(provider,value,params,controller.signal,coachCache) : coachLayout(value,params.get("seat") ?? undefined);
                usage=1;
                res.setHeader("X-API-Usage","1");
                return res.end(JSON.stringify(result));
            }
            if (between) {
                const start=performance.now();
                usage=0;
                const [,slug,from,to]=between;
                const label=between.slice(2).map(code=>/^[a-z][a-z0-9]{0,4}$/i.test(code)?code.toUpperCase():"invalid").join("/");
                res.once("finish",()=>logs.record("/api/v1/"+slug+"/"+label,res.statusCode,performance.now()-start,[],usage));
                res.setHeader("X-API-Usage","0");
                const params=new URLSearchParams(req.url.slice(path.length));
                for (const key of params.keys()) {
                    if (!["via","date"].includes(key) || params.getAll(key).length!==1) throw new ApiError("BAD_REQUEST");
                }
                const lookup=slug==="station-routes"?stationRoutes:betweenStations;
                const result=lookup(from,to,{databaseFile,via:params.get("via")??undefined,date:params.get("date")??undefined});
                usage=result.data.count ? 1 : 0;
                res.setHeader("X-API-Usage",String(usage));
                return res.end(JSON.stringify(result));
            }
            if (live) {
                res.setHeader("Cache-Control","no-store");
                if (mode==="database") throw new ApiError("NOT_FOUND");
                const params=new URLSearchParams(req.url.slice(path.length));
                if (params.size && (params.size!==1 || !params.has("date"))) throw new ApiError("BAD_REQUEST");
                let result;
                try {
                    result=await liveStatus(value,{databaseFile,provider:requestedProvider,date:params.get("date")??undefined,
                        providerLog,signal:controller.signal});
                } finally {
                    usage=providerLog.length;
                    res.setHeader("X-API-Usage",String(usage));
                }
                return res.end(JSON.stringify(result));
            }
            if (historical) {
                res.setHeader("X-API-Usage","0");
                const params = new URLSearchParams(req.url.slice(path.length));
                if (params.size && (endpoint!=="train-history" || params.size!==1 || !params.has("date")))
                    throw new ApiError("BAD_REQUEST");
                const result = endpoint==="average-train-delay" ? averageDelay(value,{databaseFile})
                    : await trainHistory(value,{date:params.get("date") ?? undefined,databaseFile,signal:controller.signal});
                usage=1;
                res.setHeader("X-API-Usage","1");
                return res.end(JSON.stringify(result));
            }
            if (dailyReport) {
                const start=performance.now();
                usage=0;
                res.once("finish",()=>logs.record(path,res.statusCode,performance.now()-start,[],usage));
                res.setHeader("Cache-Control","no-store");
                res.setHeader("X-API-Usage","0");
                const params=new URLSearchParams(req.url.slice(path.length));
                if (params.getAll("date").length>1) throw new ApiError("BAD_REQUEST");
                if (dailyReport===fogReport && [...params.keys()].some(key=>key!=="date")) throw new ApiError("BAD_REQUEST");
                const result=dailyReport({databaseFile,date:params.get("date")??undefined});
                usage=1;
                res.setHeader("X-API-Usage","1");
                return res.end(JSON.stringify(result));
            }
            if (path === "/logs/data") {
                res.setHeader("Cache-Control","no-store");
                return res.end(JSON.stringify(logs.read()));
            }
            if (assets.has(path)) {
                const [name, type, slug] = assets.get(path);
                const folder = join(__dirname, "../frontend/playground");
                let content = await readFile(join(folder, name));
                if (type === "text/html") {
                    const header = await readFile(join(folder,"header.html"),"utf8");
                    const active = ["/logs","/health"].includes(path) ? path : name === "../docs/index.html" ? "/api-docs" : "/playground";
                    const nav = header.replace('<a href="' + active + '"', '<a aria-current="page" href="' + active + '"');
                    content = content.toString().replace("<!-- navigation -->",nav);
                    if (path === "/health") {
                        const catalog=JSON.stringify(require("./health")()).replaceAll("<","\\u003c");
                        content=content.replace("<!-- checks -->",()=>catalog);
                    }
                    if (slug !== undefined) content = docs.render(content,slug);
                    if (name === "index.html") {
                        content=content.replace("<!-- layouts -->",coachLayout.variants.map(v=>"<option>"+v+"</option>").join(""));
                        content=content.replace("CATEGORY_ALIASES",byCategory.categories.join(" ")).replace("<!-- categories -->",byCategory.categories.map(value=>
                            `<option value="${value}">${value.replaceAll("-"," ").replace(/\b[a-z]/g,c=>c.toUpperCase())}</option>`).join(""));
                        const examples = JSON.stringify(docs.exampleData).replaceAll("&","&amp;").replaceAll("<","&lt;");
                        content = content.replace("<!-- examples -->",()=>examples);
                    }
                }
                res.setHeader("Content-Type", type + "; charset=utf-8");
                res.setHeader("Content-Security-Policy", "default-src 'self'; " + (name==="index.html" ? "frame-src https://www.openstreetmap.org; img-src 'self' data: https://tile.openstreetmap.org; " : "") + "object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
                return res.end(content);
            }
            if (comparison) {
                return res.end(JSON.stringify(schedules.readComparison(comparison[1], { databaseFile })));
            }
            if (exactStation) {
                res.setHeader("Cache-Control","no-store");
                res.setHeader("X-API-Usage","0");
                const params = new URLSearchParams(req.url.slice(path.length));
                const dates = params.getAll("date");
                if ((isBoard && requestedProvider && params.has("provider")) || params.getAll("provider").length > 1) throw new ApiError("BAD_REQUEST");
                if (dates.length > 1) throw new ApiError("INVALID_DATE");
                let result;
                try {
                    result = isBoard
                        ? await timetable(value,{databaseFile:timetableDb,provider:boardProvider,providerLog,date:dates[0],signal:controller.signal})
                        : endpoint === "live-station" ? await liveStation(value,{params,read:stationBoards,databaseFile})
                        : isLocation ? stationLocation(value,{databaseFile}) : stationByCode(value,{databaseFile});
                } finally {
                    usage = providerLog.length || (result ? 1 : 0);
                    res.setHeader("X-API-Usage",String(usage));
                }
                return res.end(JSON.stringify(result));
            }
            if (request === stationAmenities) {
                res.setHeader("Cache-Control","no-store");
                const result = await request(value,{provider,databaseFile,signal:controller.signal,storedOnly:mode === "database"});
                return res.end(JSON.stringify(result));
            }
            if (preview || suggest || nameComparison || request === byName) {
                let name;
                try { name = decodeURIComponent(preview?.[2] ?? nameComparison?.[1] ?? value); }
                catch { throw new ApiError("BAD_REQUEST"); }
                const counts = new URLSearchParams(req.url.slice(path.length)).getAll("count");
                if (counts.length > 1) throw new ApiError("BAD_REQUEST");
                // Type-ahead previews never enter the public API request log.
                if (preview) {
                    res.setHeader("Cache-Control","no-store");
                    res.setHeader("X-API-Usage","0");
                    return res.end(JSON.stringify(directorySearch(name,{databaseFile,count:counts[0]})));
                }
                const lookup = suggest ? directorySearch : nameComparison ? byName.compare : mode === "request" ? byName : byName.readStored;
                res.setHeader("Cache-Control","no-store");
                const result = await lookup(name,{provider,count:counts[0],providerLog,databaseFile,signal:controller.signal});
                if (!nameComparison) {
                    usage = Math.ceil(result.data.count / 10);
                    res.setHeader("X-API-Usage", String(usage));
                }
                return res.end(JSON.stringify(result));
            }
            const trainNumber = value;
            let result;
            if (mode === "database") {
                if (endpoint==="train-information" && provider.toLowerCase()==="consensus") {
                    usage=0;
                    res.setHeader("X-API-Usage","0");
                }
                result = request.readStored(trainNumber, { provider, databaseFile });
                if (usage===0 && endpoint==="train-information") {
                    usage=1;
                    res.setHeader("X-API-Usage","1");
                }
            } else {
                res.setHeader("Cache-Control", "no-store");
                const defaultProvider = endpoint === "train-by-number" ? undefined : "Consensus";
                result = await request(trainNumber, { provider: provider ?? defaultProvider, signal: controller.signal, databaseFile, providerLog });
            }
            res.end(JSON.stringify(result));
        } catch (error) {
            if (res.destroyed) return;
            const body = errorResponse(error);
            res.statusCode = body.status;
            res.end(JSON.stringify(body));
        }
    });
    if (databaseFile === ":memory:") server.once("close",()=>timetableDb.close());
    if (autoMapSync) {
        server.once("listening",nationwide.start);
        server.once("listening",stationBoards.start);
    }
    server.once("close",stationBoards.close);
    server.once("close",nationwide.close);
    server.once("close",coachCache.close);
    server.once("close",reservationCache.close);
    server.once("close",logs.close);
    return server;
}

if (require.main === module) {
    const start = require("./start");
    const port = Number(process.argv.find(arg => arg.startsWith("--port="))?.slice(7) ?? 3000);
    const origin = "http://127.0.0.1:" + port;
    const server=createTrainServer({autoMapSync:true});
    start(server, port, {replacePort:process.argv.includes("--replace-port")}).then(() => {
        console.log("RailData listening on " + origin);
        const {maintain}=require("./api/v1/cancelled-trains/publication");
        const {today}=require("./refresh");
        function cleanup() {
            const day=today();
            try { maintain(day); }
            catch (err) {
                console.error("Exception cleanup failed",err.message);
                setTimeout(cleanup,60000).unref();
                return;
            }
            const midnight=Date.parse(day+"T00:00:00+05:30")+86400000;
            setTimeout(cleanup,Math.max(1000,midnight-Date.now())).unref();
        }
        cleanup();
        const recovery=require("./refresh").manager();
        function retryExceptions() {
            try {
                recovery.recover()?.catch(error=>console.error("Exception retry failed",error.message));
            } catch (error) { console.error("Recovery check failed",error.message); }
        }
        let schedule;
        function refreshTimetable() {
            try {
                for (const name of ["schedules","erail"]) {
                    recovery.autoSchedule(name)?.catch(error=>console.error(name+" sync failed",error.message));
                }
                recovery.run("timetable")?.catch(error=>console.error("Timetable sync failed",error.message));
            } catch (error) { console.error("Timetable check failed",error.message); }
            // Align checks to the clock so midnight IST is a scheduled tick even after standby.
            schedule=setTimeout(refreshTimetable,60000-Date.now()%60000).unref();
        }
        refreshTimetable();
        server.once("close",()=>clearTimeout(schedule));
        retryExceptions();
        const exceptionTimer=setInterval(retryExceptions,15000).unref();
        server.once("close",()=>clearInterval(exceptionTimer));
        if (process.platform === "win32" && process.argv.includes("--open")) {
            const { execFile } = require("node:child_process");
            const url = origin + "/playground";
            execFile("cmd.exe", ["/d", "/c", "start", "", url], { windowsHide: true }, error => {
                if (error) console.warn("Open " + url + " in your browser.");
            });
        }
    }).catch(error => {
        console.error(error.code === "EADDRINUSE"
            ? origin + " is still in use. Check the listener and your Windows permissions."
            : error.message);
        process.exitCode = 1;
    });
}

module.exports = createTrainServer;
