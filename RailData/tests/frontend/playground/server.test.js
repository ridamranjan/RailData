"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const startTestServer = require("../../../test-support/server");
const { load } = require("cheerio");
const request = require("../../../src/api/v1/train-information/request");
const { available, matchesEndpoint } = require("../../../frontend/playground/app");
test("endpoint search matches partial words, spaces and hyphens", () => {
    assert.ok(matchesEndpoint("train-information","TRAIN inf"));
    assert.ok(matchesEndpoint("live-train-status","live-train"));
    assert.ok(!matchesEndpoint("train-information","live"));
});
const { readdirSync } = require("node:fs");
const { join } = require("node:path");

test("health probes use recent Indian journey dates across midnight and year boundaries",()=>{
    const {checks}=require("../../../src/monitoring/health")(Date.parse("2026-12-31T18:30:00Z"));
    const paths=checks.map(check=>check.path);
    assert.ok(paths.includes("/api/v1/coach-layout/request/NTES/12345?date=2026-12-31"));
    assert.ok(paths.includes("/api/v1/live-train-status/request/RailYatri/12345?date=2026-12-31"));
    assert.ok(paths.includes("/api/v1/train-history/12952?date=2026-12-29"));
    assert.ok(paths.includes("/api/v1/live-train-status/request/WhereIsMyTrain/12345"));
});

test("playground serves local assets and exposes registered providers only", async t => {
    const { client, origin } = await startTestServer(t);
    const get = path => client(origin + path);
    const page = await get("/playground");
    assert.equal(page.status, 200);
    const $ = load(await page.text());
    assert.deepEqual($("#provider input[type=radio]").toArray().map(o => $(o).val()).sort(),
        [...request.providers].sort());
    assert.equal(new Set($("#provider [data-icon]").toArray().map(o=>$(o).attr("data-icon"))).size,request.providers.length);
    assert.equal($('[src="/playground/leaflet.js"], [href="/playground/leaflet.css"]').length, 0);
    const scripts = $("script[src]").map((_, script) => new URL($(script).attr("src"), origin).pathname).get();
    for (const name of ["comparison", "previews", "live-map"]) {
        const path = "/playground/" + name + ".js";
        assert.ok(scripts.includes(path) && scripts.indexOf(path) < scripts.indexOf("/playground/app.js"));
        assert.equal((await get(path)).status, 200);
    }
    const endpoints = $("#endpoint option").toArray().map(o=>$(o).val());
    const modes = JSON.parse($("#endpointModes").text());
    assert.deepEqual(Object.keys(modes).sort(), [...endpoints].sort());
    for (const endpoint of endpoints) {
        for (const mode of ["request", "combined", "seqential", "layout", "database"]) {
            assert.equal(modes[endpoint].includes(mode), available(endpoint, mode), endpoint + "/" + mode);
        }
    }
    const folders = readdirSync(join(__dirname,"../../../src/api/v1"),{withFileTypes:true})
        .filter(entry=>entry.isDirectory()).map(entry=>entry.name);
    const testFolders = readdirSync(join(__dirname,"../../api/v1"),{withFileTypes:true})
        .filter(entry=>entry.isDirectory()).map(entry=>entry.name);
    assert.equal(endpoints.length,25);
    assert.equal(new Set(endpoints).size, endpoints.length, "Each example needs a unique endpoint");
    for (const query of ["diverted-trains","rescheduled trains"]) {
        assert.ok(matchesEndpoint("cancelled-trains",query,$("#endpoint option[value=cancelled-trains]").attr("data-alias")));
    }
    assert.equal($("#syncRefresh").length,0);
    assert.equal($('nav a[href="/health"]').length,1);
    const health=load(await (await get("/health")).text());
    assert.equal(health('nav a[aria-current=page]').attr("href"),"/health");
    assert.equal(health("main #syncRefresh").length,1);
    const {checks,planned}=JSON.parse(health("#catalog").text());
    assert.equal(planned.length,0);
    assert.equal(checks.length,58);
    for (const provider of ["RedBus","eRail","RailRestro","RailJournal","Consensus"])
        assert.ok(checks.some(check=>check.slug==="live-train-status" && check.type===provider));
    const pnrChecks=checks.filter(c=>c.slug==="pnr-status");
    assert.deepEqual(pnrChecks.map(c=>c.type).sort(),
        ["ConfirmTKT","Consensus","IndianRailways","Sequential","eRail","redBus"]);
    for (const check of pnrChecks) {
        assert.equal(check.path,"/api/v1/pnr-status/request/"+check.type);
        assert.equal(check.method,"POST");
        assert.deepEqual(check.body,{pnr:"1234567890"});
    }
    assert.ok(checks.some(c=>c.path==="/api/v1/train-information/database/Consensus/12345"));
    assert.equal($("#savedSchedule").length,1);
    assert.equal(new Set(checks.map(c=>c.path)).size,checks.length);
    assert.equal(new Set(checks.map(c=>c.slug)).size,25);
    assert.equal(checks.filter(c=>c.slug==="cancelled-trains").length,1);
    for (const c of checks) assert.ok(endpoints.includes(c.slug));
    for (const asset of ["/health/app.js","/health/style.css"]) assert.equal((await get(asset)).status,200);
    assert.deepEqual(endpoints.sort(),folders.sort());
    assert.deepEqual(endpoints,testFolders.sort());
    const categories = ["rajdhani","shatabdi","jan-shatabdi","garib-rath","superfast","mail-express","special","heritage","premium"];
    for (const slug of ["station-search","diverted-trains","rescheduled-trains","train-schedule","partially-cancelled-trains",
        "trains-between-stations-via-station",...categories.map(name=>name+"-trains")]) {
        assert.ok(!endpoints.includes(slug));
        assert.equal((await get("/api-docs/"+slug)).status,404);
    }
    for (const [slug,term] of [["station-autocomplete","station search"],["train-information","train schedule"],
        ["cancelled-trains","partially cancelled"],["trains-between-stations","via station"],
        ...categories.map(name=>["trains-by-category",name])]) {
        const option = $('#endpoint option[value="'+slug+'"]');
        assert.ok(matchesEndpoint(slug,term,option.attr("data-alias") || option.attr("data-parameters")),term);
    }
    for (const name of endpoints) {
        assert.equal(available(name,"seqential"),["live-train-status","station-timetable","train-information","pnr-status"].includes(name));
        assert.equal(available(name,"combined"),["live-train-status","station-timetable","train-information","pnr-status"].includes(name));
        assert.equal(available(name,"request"),["pnr-status","reservation-chart","seat-availability","train-fare","live-station","live-train-map","coach-layout","live-train-status","fog-affected-trains","cancelled-trains","station-timetable","stations-by-name","station-by-code","station-location-on-map","station-autocomplete","station-amenities","train-autocomplete","train-information","train-history","average-train-delay","train-by-number","trains-by-name","trains-by-category","trains-between-stations","station-routes"].includes(name));
        assert.equal(available(name,"database"),false);
    }
    assert.equal($("#endpoint").val(), "train-information");
    assert.equal($('input[name="liveSource"][value="Consensus"]').length,0);
    assert.deepEqual($("#endpointVersion input[type=radio]").toArray().map(r=>$(r).val()),["v1"]);
    assert.equal($("#endpointVersion input:checked").val(),"v1");
    assert.equal(available("train-information","combined","v2"),false);
    assert.equal($("#trainCategory").val(),"rajdhani");
    assert.ok($("#trainCategory option[value=jan-shatabdi]").length);
    assert.equal($("#resultCount").val(),"10");
    assert.equal($("#countMessage, #seqentialMessage").length,2);
    assert.equal($("#endpointType input[type=radio]:checked").val(), "combined");
    assert.deepEqual($("#endpointType input").toArray().map(input=>$(input).val()), ["layout","combined","seqential","request"]);
    assert.deepEqual($("#coachProviders input").toArray().map(e=>$(e).val()),["NTES","EaseMyTrip","TrainMate"]);
    assert.equal($("#layout option").length,8);
    assert.ok(available("coach-layout","layout"));
    assert.ok(available("live-train-map","request"));
    assert.equal($("#compareTab").text(), "Comparison");
    assert.equal($("header #showCode").attr("href"), "/playground#code-examples");
    assert.equal($("#codeMenu select").length,0);
    assert.equal($("#codeMenu #exampleCards").length,1);
    assert.deepEqual($("#categories button").toArray().map(b=>$(b).text()),["All","Live providers","Consensus","Seqential","Errors"]);
    const samples = JSON.parse($("#exampleData").text());
    assert.equal(samples.unavailable.status,404);
    assert.equal(samples["train-by-number"].data.query,"22824");
    assert.ok(samples.errors.every(item=>item.output.status >= 400));
    assert.equal($("dialog#codeMenu").length, 0);
    for (const [path, type] of [
        ["/", "text/html"], ["/playground/", "text/html"],
        [$("script").attr("src"), "text/javascript"], ["/time.js", "text/javascript"],
        [$("link[rel=stylesheet]").attr("href"), "text/css"], ["/playground/train.svg", "image/svg+xml"],
        ["/logs","text/html"], ["/api-docs","text/html"], ["/logo.svg","image/svg+xml"]
    ]) {
        const asset = await get(path);
        assert.equal(asset.status, 200);
        assert.equal(asset.headers.get("content-type").split(";")[0], type);
    }
    for (const path of ["/playground/unknown.js", "/src/server.js", "/database/train-information.sqlite"]) {
        assert.equal((await get(path)).status, 404);
    }
    assert.equal($("nav .version").length,0);
    await get("/api/v1/train-information/database/Consensus/01234?unused=test");
    const rows = await (await get("/logs/data")).json();
    assert.equal(rows.length,1);
    assert.equal(rows[0].path,"/api/v1/train-information/database/Consensus/01234");
    assert.equal(rows[0].status,404);
});

test("docs link every catalog entry and distinguish implemented operations", async t => {
    const { client, origin } = await startTestServer(t);
    const get = path => client(origin + path);
    const home = load(await (await get("/docs")).text());
    const playground = load(await (await get("/playground")).text());
    const paths = home("#links a").toArray().map(a=>home(a).attr("href"));
    for (const option of playground("#endpoint option").toArray()) {
        assert.ok(paths.includes("/api-docs/" + playground(option).val()));
    }
    assert.equal(home("article tbody a").length,25);
    for (const id of ["from","to","via","travelDate","swapStations"]) assert.equal(playground("#"+id).length,1);
    for (const path of paths) {
        const res = await get(path);
        assert.equal(res.status,200,path);
        const $ = load(await res.text());
        const active = $('#links a[aria-current="page"]');
        assert.equal(active.length, 1, path);
        assert.equal(active.attr("href"),path);
        const badge = active.find("b").text();
        const action = $('article a:contains("Try in Playground")');
        assert.equal(action.length, ["GET","POST"].includes(badge) ? 1 : 0);
        if (!badge) continue;
        assert.equal($("[data-lang]").length,3);
        const body = JSON.parse($("#response").text());
        if (badge==="POST") {
            assert.equal(path,"/api-docs/pnr-status");
            const providers=playground("#pnrProviders input");
            assert.deepEqual(providers.map((_,el)=>playground(el).val()).get(),
                ["IndianRailways","ConfirmTKT","redBus","eRail"]);
            assert.equal(providers.filter("[disabled]").length,0);
            assert.equal(playground("#pnrLoad, #pnrAnswer").length,0);
            assert.equal(playground("#pnrNumber").attr("type"),"password");
            assert.equal(playground("#pnrNumber").attr("name"),undefined);
            assert.match($("#curl").text(),/pnr-status\/request\/IndianRailways/);
            assert.equal($('[data-provider="Consensus"]').length,1);
            assert.equal(JSON.parse($("#consensusResponse").text()).data.providers.length,4);
            assert.equal(body.data.pnr,"9999999999");
            assert.equal(body.data.passengers[0].current.status,"CNF");
            assert.equal(action.attr("href"),"/playground?endpoint=pnr-status&mode=request");
            continue;
        }
        if (badge === "GET") {
            const preset = new URL(action.attr("href"),"http://localhost");
            assert.equal(preset.pathname,"/playground");
            const slug = path.split("/").at(-1);
            assert.equal(preset.searchParams.get("endpoint"),slug);
            if (slug==="reservation-chart") {
                assert.equal(preset.searchParams.get("boardingStation"),"HWH");
                assert.equal(playground("#chartStation").val(),"HWH");
                assert.equal(body.data.coachDetails[0].berths[0].segments[0].occupied,true);
                assert.match($("#curl").text(),/reservation-chart\/12345\/HWH/);
                continue;
            }
            if (["seat-availability","train-fare"].includes(slug)) {
                assert.deepEqual(playground("[name=reservationProvider]").map((_,e)=>playground(e).val()).get(),["IndianRailways","ConfirmTKT","ixigo"]);
                assert.match($("body").text(),/ixigo/);
            }
            if (slug==="seat-availability") {
                assert.equal(preset.searchParams.get("class"),"3A");
                assert.equal(preset.searchParams.get("quota"),"GN");
                assert.ok($("#curl").text().includes("/seat-availability/12345/HWH/GHY?class=3A&quota=GN"));
                assert.equal(body.data.count,body.data.availability.length);
                assert.equal(body.data.availability[1].status,"WAITLIST");
                assert.equal(body.data.availability[1].availabilityText,"WL 88");
                assert.equal(body.data.availability[0].canBook,false);
                assert.equal(body.data.availability[0].status,"NOT_AVAILABLE");
                assert.equal(body.data.availability[3].predictionExactMatch,false);
                assert.equal(body.data.availability[3].predictionFor,"WL 123");
                continue;
            }
            if (slug==="train-fare") {
                assert.equal(preset.searchParams.get("class"),"3A");
                assert.equal(playground("#fareQuota").val(),"GN");
                assert.ok($("#curl").text().includes("/train-fare/12345/HWH/GHY?class=3A&quota=GN"));
                assert.equal(body.data.currency,"INR");
                assert.equal(body.data.totalFare,1418);
                continue;
            }
            if (slug==="coach-layout") {
                assert.equal(preset.searchParams.get("layout"),"SL-72");
                assert.equal(preset.searchParams.get("seat"),"7");
                assert.ok($("#curl").text().includes("/coach-layout/SL-72?seat=7"));
                assert.equal(body.data.selectedSeat.type,"SL");
                continue;
            }
            if (slug === "station-routes") {
                for (const key of ["from","to","via"]) assert.equal(preset.searchParams.get(key),body.data[key]);
                assert.ok($("#curl").text().includes("/station-routes/HWH/BHP?via=BWN"));
                assert.equal(body.data.count,body.data.routes.length);
                assert.equal(body.data.routes[0].trainCount,body.data.totalTrains);
                continue;
            }
            if (slug === "trains-between-stations") {
                for (const field of ["from","to","via"]) assert.equal(preset.searchParams.get(field),body.data[field]);
                assert.ok($("#curl").text().includes("/trains-between-stations/HWH/GHY?via=NJP"));
                assert.equal(body.data.trains[0].travelMinutes,1055);
                continue;
            }
            if (slug === "fog-affected-trains") {
                assert.equal(body.data.coverage,"partial");
                assert.equal(body.data.count,body.data.trains.length);
                assert.equal(preset.searchParams.get("mode"),"request");
                assert.ok($("#curl").text().includes("/api/v1/fog-affected-trains"));
                continue;
            }
            if (slug === "cancelled-trains") {
                assert.equal(body.summary.fullyCancelled,body.data.fullyCancelledTrains.length);
                assert.ok($("#curl").text().includes("/api/v1/cancelled-trains"));
                continue;
            }
            if (slug === "station-amenities") {
                assert.equal(preset.searchParams.get("stationCode"),"ASN");
                assert.ok($("#curl").text().includes("/station-amenities/request/RailDrishti/ASN"));
                assert.equal(Object.keys(body.data).length,25);
                continue;
            }
            if (slug === "stations-by-name") {
                assert.equal(preset.searchParams.get("query"),"howrah");
                assert.ok($("#curl").text().includes("/api/v1/stations-by-name/howrah?count=10"));
                assert.equal(body.data.stations[0].stationCode,"HWH");
                continue;
            }
            if (slug==="live-train-map") {
                assert.ok($("#curl").text().includes("/api/v1/live-train-map"));
                assert.equal(preset.searchParams.has("trainNo"),false);
                assert.equal(body.data.count,body.data.trains.length);
                continue;
            }
            if (slug === "live-train-status") {
                assert.equal(preset.searchParams.get("trainNo"),"12010");
                assert.equal(preset.searchParams.get("provider"),"NTES");
                assert.ok($("#curl").text().includes("/live-train-status/request/NTES/12010"));
                assert.equal(body.data.timeline[0].type,"stoppage");
                assert.equal(body.data.timeline[body.data.progress.currentStationIndex-1].stationCode,"MMCT");
                assert.equal(body.data.coachPosition.length,23);
                assert.equal($("[data-provider]").length,10);
                for (const provider of ["RedBus","eRail","RailRestro","RailJournal","Consensus"])
                    assert.equal($(`[data-provider="${provider}"]`).length,1);
                continue;
            }
            if (slug === "station-timetable") {
                assert.equal(preset.searchParams.get("stationCode"),"ST");
                assert.ok($("#curl").text().includes("/station-timetable/request/NTES/ST"));
                assert.equal(body.data.totalTrains,body.data.trains.length);
                continue;
            }
            if (slug === "live-station") {
                assert.equal(preset.searchParams.get("stationCode"),"ST");
                assert.deepEqual(playground("#liveHours option").map((_,option)=>playground(option).val()).get(),["1","2","3","4","5","6","7","8"]);
                assert.equal(playground("#liveHours").val(),"8");
                assert.equal(playground("#liveMinutes").val(),"0");
                assert.ok($("#curl").text().includes("/api/v1/live-station/ST?hours=1&minutes=30&to=BRC"));
                assert.equal(body.data.trains[0].arrival.delayMinutes,102);
                continue;
            }
            if (slug === "station-location-on-map") {
                assert.equal(preset.searchParams.get("stationCode"),"ASN");
                assert.ok($("#curl").text().includes("/api/v1/station-location-on-map/ASN"));
                assert.equal(body.data.coordinates.latitude,23.691101);
                assert.equal(new URL(body.data.mapUrl).hostname,"www.openstreetmap.org");
                continue;
            }
            if (slug === "station-by-code") {
                assert.equal(preset.searchParams.get("stationCode"),"ASN");
                assert.ok($("#curl").text().includes("/api/v1/station-by-code/ASN"));
                assert.equal(body.data.stations[0].stationName,"ASANSOL JN");
                assert.equal(body.data.stations[0].railwayName,"Eastern Railway");
                assert.equal(body.data.stations[0].district,null);
                assert.equal(body.data.stations[0].category,"NSG2");
                continue;
            }
            if (slug === "station-autocomplete") {
                assert.equal(preset.searchParams.get("query"),"NDLS");
                assert.ok($("#curl").text().includes("/api/v1/station-autocomplete/NDLS?count=10"));
                assert.equal(body.data.stations[0].stationCode,"NDLS");
                continue;
            }
            if (slug === "train-autocomplete") {
                assert.equal(preset.searchParams.get("query"),"20861");
                assert.equal(preset.searchParams.get("mode"),"request");
                assert.ok($("#curl").text().includes("/api/v1/train-autocomplete/20861?count=10"));
                assert.equal(body.data.trains[0].trainNo,"20861");
                assert.equal($("[data-provider]").length,0);
                continue;
            }
            assert.ok($("#curl").text().includes("/api/v1/" + slug + "/"));
            assert.equal(Object.hasOwn(body.data,"route"),slug === "train-information");
            const mode = slug === "train-information" ? "combined" : "request";
            assert.equal(preset.searchParams.get("mode"),mode);
            assert.ok(available(preset.searchParams.get("endpoint"),mode));
            const input = slug === "trains-by-category" ? "category" : slug === "trains-by-name" ? "trainName" : "trainNo";
            const query = slug === "trains-by-category" ? "rajdhani" : slug === "trains-by-name" ? "bbs" : slug === "train-by-number" ? "22824" : "12345";
            assert.equal(preset.searchParams.get(input),query);
            if (mode === "request") {
                assert.equal(preset.searchParams.has("provider"),false);
                assert.ok($("#curl").text().includes("/api/v1/" + slug + "/" + query));
                assert.ok($("article").text().includes("Default"));
                assert.ok(!$("article").text().includes("Seqential"));
            } else assert.ok($("#curl").text().includes("/request/Consensus/" + query));
            assert.equal(body.data.trainInfo?.train_no ?? body.data.trainNo ?? body.data.query,query);
            assert.ok($("article table").text().includes(input));
            const providers = mode === "combined" ? ["Consensus","Seqential",...request.providers] : [];
            assert.deepEqual($("[data-provider]").toArray().map(b=>$(b).attr("data-provider")).sort(),providers.sort());
            if (mode === "request") assert.ok(!$("article").text().includes("Consensus"));
        } else {
            assert.equal(body.error.code,"NOT_FOUND");
        }
    }
    assert.equal((await get("/docs/unknown")).status,404);
    assert.equal((await get("/docs/train-directory")).status,404);
    assert.equal((await get("/api-docs/train-directory")).status,404);
    assert.ok(!paths.includes("/api-docs/train-directory"));
    const canonical = await (await get("/api-docs/train-information")).text();
    for (const alias of ["/docs/train-information/request", "/api-docs/train-information/request/", "/docs/train-information/"]) {
        const response = await get(alias);
        assert.equal(response.status, 200, alias);
        assert.equal(await response.text(), canonical, alias);
    }
    assert.deepEqual(await (await get("/logs/data")).json(),[]);
});

test("chart map switches coaches, distinguishes occupancy and displays selected segments",()=>{
    const {renderOccupancy,berthState}=require("../../../frontend/playground/app");
    const el=(tag,text,css)=>({tag,text,css,style:{},children:[],
        append(...nodes){this.children.push(...nodes);},
        replaceChildren(...nodes){this.children=nodes;},
        setAttribute(key,value){this[key]=value;}});
    const berth=(berthNumber,a,b)=>({berthNumber,from:"HWH",to:"GHY",enabled:true,segments:[
        {from:"HWH",to:"NJP",occupied:a,quota:"GN"},{from:"NJP",to:"GHY",occupied:b}
    ]});
    const box=el("div");
    const full=berth(1,true,true);
    assert.equal(berthState({...full,enabled:false}),"unknown");
    assert.equal(berthState({...full,segments:full.segments.slice(0,1)}),"unknown");
    renderOccupancy(box,[{coach:"B1",class:"3A",berths:[full,berth(2,true,false),berth(3,false,false),berth(4,null,false)]},
        {coach:"B2",class:"3A",berths:[full]}],el);
    const [header,legend,info,map]=box.children;
    const buttons=map.children[0].children.filter(n=>n.tag==="button");
    assert.deepEqual(buttons.map(n=>n.css),["coachSeat full","coachSeat partial","coachSeat vacant","coachSeat unknown"]);
    buttons[1].onclick();
    assert.match(info.children[1].text,/HWH → NJP · Occupied · GN/);
    assert.match(info.children[2].text,/NJP → GHY · Vacant/);
    header.children[1].value="1";
    header.children[1].onchange();
    assert.equal(map.children[0].children.length,1);
    assert.match(legend.children[2].text,/Fully occupied +1/);
});
