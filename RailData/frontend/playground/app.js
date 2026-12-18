"use strict";

async function loadSchedules(number, providers, get = fetch) {
    if (!/^\d{5}$/.test(number)) throw new Error("Invalid train number");
    const empty = status => [...providers,"Combined"].map(provider=>({provider,status}));
    try {
        const path = "/playground/comparison/" + number;
        const response = await get(path, { cache: "no-store", redirect: "error", mode: "same-origin" });
        if (response.status === 404) return empty("No record");
        const {data,comparison} = await response.json();
        if (!response.ok || data?.trainInfo?.train_no !== number || !comparison?.selected) {
            return empty("Read failed");
        }
        const records = providers.map(provider => ({
            provider, data: comparison.records[provider], status: "No record"
        }));
        return [...records, { provider:"Combined", data, selected:comparison.selected }];
    } catch {
        return empty("Read failed");
    }
}

function compareRows(records, route, byNumber = false) {
    const rows = [];
    const selected = records.at(-1)?.selected;
    function add(group, label, values, source) {
        const keys = (selected ? values.slice(0,-1) : values).map(value => {
            if (Array.isArray(value)) return value.length ? JSON.stringify([...value].sort()) : null;
            if (value == null || String(value).trim() === "") return null;
            return String(value).trim().replace(/\s+/g, " ").toUpperCase();
        });
        const distinct = new Set(keys.filter(key => key !== null));
        const missing = keys.map((key,i) => key === null && Boolean(records[i].data));
        const conflict = distinct.size > 1;
        const gap = distinct.size > 0 && missing.some(Boolean);
        rows.push({group, label, values, missing, conflict, gap, source});
    }
    const read = getter => records.map(r => r.data && getter(r.data));
    if (byNumber === "name") {
        const numbers = new Set(records.flatMap(record=>[...record.data?.keys() ?? []]));
        for (const number of [...numbers].sort()) {
            for (const [key,label] of Object.entries({trainName:"Train name",daysOfRun:"Days of run",trainType:"Train type",
                sourceDeparture:"Departure",travelMinutes:"Travel time (min)",scheduleFetchedAt:"Schedule fetched"})) {
                add(number,label,read(trains=>trains.get(number)?.[key]));
            }
        }
        return rows;
    }
    if (byNumber) {
        for (const [field,label] of Object.entries({train_no:"Train number",train_name:"Train name",running_days:"Days of run",type:"Train type"})) {
            add("", label, read(({trainInfo}) => field === "running_days"
                ? ["MON","TUE","WED","THU","FRI","SAT","SUN"].filter((_,i)=>trainInfo.running_days?.[i]==="1").join(", ") || null
                : trainInfo[field]), selected?.trainInfo[field]);
        }
        return rows;
    }
    if (!route) {
        const labels = {
            train_no:"Train number",train_name:"Train name",type:"Train type",type_code:"Type code",
            from_stn_name:"Origin",from_stn_code:"Origin code",to_stn_name:"Destination",
            to_stn_code:"Destination code",from_time:"Departure",to_time:"Arrival",
            travel_time:"Travel time",total_distance:"Distance (km)",destination_day:"Arrival day",
            running_days:"Running days",classes:"Travel classes",pantry_type:"Pantry",train_name_hindi:"Hindi name"
        };
        for (const [field,label] of Object.entries(labels)) add("",label,read(d=>d.trainInfo[field]),selected?.trainInfo[field]);
        add("", "Stops", read(d=>d.route.length),selected?.trainInfo.stops);
        return rows;
    }
    // Match stations by code and visit, even when a provider omits a stop.
    const visits = new Set();
    const indexes = records.map(({data})=>{
        const counts = new Map();
        const stops = new Map();
        data?.route.forEach((stop,index)=>{
            const count = (counts.get(stop.stnCode) ?? 0) + 1;
            counts.set(stop.stnCode,count);
            const key = stop.stnCode + (count > 1 ? " · visit " + count : "");
            visits.add(key);
            stops.set(key,{...stop,position:index+1});
        });
        return stops;
    });
    const labels = {position:"Stop number",stnName:"Station",day:"Day",arrival:"Arrival",
        departure:"Departure",haltMinutes:"Halt (min)",distance:"Distance (km)",platform:"Platform",
        stationNameHindi:"Hindi name",division:"Division",daysOfArrival:"Arrival days",
        directionChangeCount:"Direction changes",latitude:"Latitude",longitude:"Longitude"};
    for (const key of visits) {
        const position = indexes.at(-1).get(key)?.position;
        for (const [field,label] of Object.entries(labels)) {
            add(key,label,indexes.map(index=>{
                const stop = index.get(key);
                return stop?.[field] ?? stop?.coordinates?.[field];
            }),selected?.route[position-1]?.[field]);
        }
    }
    return rows;
}

function available(endpoint, mode, version = "v1") {
    return version === "v1" && (endpoint==="live-train-map" && mode==="request" || endpoint==="pnr-status" && ["combined","seqential"].includes(mode) || endpoint==="coach-layout" && mode==="layout" || endpoint==="live-train-status" && ["request","seqential"].includes(mode)
        || ["pnr-status","reservation-chart","seat-availability","train-fare","fog-affected-trains","cancelled-trains","stations-by-name","train-autocomplete","station-autocomplete","station-amenities","live-station","station-by-code","station-location-on-map","station-timetable"].includes(endpoint) && mode === "request"
        || ["train-information","station-timetable"].includes(endpoint) && ["combined","seqential","request"].includes(mode)
        || ["coach-layout","average-train-delay","train-history","train-by-number","trains-by-name","trains-by-category","trains-between-stations","station-routes"].includes(endpoint) && mode === "request");
}

function matchesEndpoint(id, query, aliases = "") {
    const terms = id + " " + aliases.toLowerCase();
    return query.trim().toLowerCase().split(/[\s-]+/).every(term => terms.includes(term));
}

function renderLiveRoute(box,{route,currentStation},el) {
    const marked=route.findIndex(s=>s.position==="current" && (!currentStation || s.stationCode===currentStation.stationCode));
    const current=marked>=0 ? marked : route.findIndex(s=>currentStation && s.stationCode===currentStation.stationCode);
    const list=el("div","","liveRoute");
    const collapsible=[];
    let group;
    for (const [index,s] of route.entries()) {
        const active=index===current;
        const position=active?"current":s.position==="passed"?"passed":"upcoming";
        if (s.isHalt) group=null;
        else if (!group) {
            let end=index+1;
            while (end<route.length && !route[end].isHalt) end++;
            const count=end-index;
            const label=count+" intermediate station"+(count===1?"":"s");
            const containsCurrent=current>=index && current<end;
            // Keep the active segment open even when all other groups collapse.
            group=el(containsCurrent?"section":"details","","liveGroup");
            group.append(el(containsCurrent?"div":"summary",label,"liveGroupLabel"));
            if (!containsCurrent) collapsible.push(group);
            list.append(group);
        }
        const row=el("div","","liveStop "+position+(!s.isHalt && !active?" passing":""));
        if (active) row.setAttribute("aria-current","location");
        row.append(el("b",[s.stationCode,s.stationName].filter(Boolean).join(" · ")),
            el("small",[active?"Last reported":null,s.isHalt?"Halt":"Pass-through",
                s.distanceKm!=null?s.distanceKm+" km":null,s.platformNumber?"PF "+s.platformNumber:null].filter(Boolean).join(" · ")));
        for (const event of ["Arrival","Departure"]) {
            if (s.timing) {
                const t=s.timing[event.toLowerCase()];
                if ((!s.isHalt && event==="Departure") || ["SRC","DSTN"].includes(t.scheduled)) continue;
                row.append(el("div",(s.isHalt?event:"Estimated passage")+" "+(t.scheduled || "—")+
                    (t.actual?(position==="upcoming"?" · Estimated ":" · Reported ")+t.actual:"")+
                    (t.delay?" · "+t.delay:"")));
                continue;
            }
            const planned=s["scheduled"+event],actual=s["actual"+event],estimate=s["estimated"+event];
            const delay=s[event.toLowerCase()+"Delay"];
            if (!planned && !actual && !estimate) continue;
            row.append(el("div",event+" "+(planned || "—")+(actual?" · Actual "+actual:estimate?" · Estimated "+estimate:"")+
                (delay==null?"":delay===0?" · On time":" · "+Math.abs(delay)+" min "+(delay>0?"late":"early"))));
        }
        (group || list).append(row);
    }
    if (collapsible.length) {
        const toggle=el("button","Show all stations");
        toggle.type="button";
        const expanded=()=>collapsible.every(g=>g.open);
        const update=()=>{toggle.textContent=expanded()?"Collapse intermediate groups":"Show all stations";};
        for (const g of collapsible) g.ontoggle=update;
        toggle.onclick=()=>{
            const open=!expanded();
            for (const g of collapsible) g.open=open;
            update();
        };
        box.append(toggle);
    }
    box.append(list);
}

function berthState(b) {
    const parts=b.segments;
    if (b.enabled===false || !parts?.length) return "unknown";
    if (parts.some(p=>p.occupied===true) && parts.some(p=>p.occupied===false)) return "partial";
    let station=b.from;
    for (const p of parts) {
        if (!station || station!==p.from || !p.to || typeof p.occupied!=="boolean") return "unknown";
        station=p.to;
    }
    if (station!==b.to) return "unknown";
    return parts[0].occupied?"full":"vacant";
}

function renderOccupancy(box,coaches,el) {
    const labels={vacant:"V · Vacant",partial:"P · Partially occupied",full:"F · Fully occupied",unknown:"? · Unknown / disabled"};
    const header=el("div","","occupancyHead");
    const choose=el("select","");
    choose.setAttribute("aria-label","Select coach");
    coaches.forEach((c,i)=>{
        const option=el("option",c.coach+" · "+c.class+" · "+c.berths.length+" berths");
        option.value=String(i);
        choose.append(option);
    });
    header.append(el("h3","Current occupancy"),choose);
    const legend=el("div","","occupancyKey");
    const map=el("div","","coachMap occupancyMap");
    const info=el("div","","stationReport");
    info.setAttribute("aria-live","polite");
    box.append(header,legend,info,map);
    function draw() {
        const coach=coaches[Number(choose.value)];
        map.replaceChildren();
        legend.replaceChildren();
        info.replaceChildren(el("small","Select a berth to see station pairs and quotas."));
        const counts={vacant:0,partial:0,full:0,unknown:0};
        const bays=new Map();
        const berths=[...coach.berths].sort((a,b)=>a.berthNumber-b.berthNumber);
        const width=coach.class==="2A"?6:8;
        const cabins=berths.every(b=>b.cabin) && new Set(berths.map(b=>b.cabin)).size>1;
        for (const [i,b] of berths.entries()) {
            const key=cabins?b.cabin:String(Math.floor(i/width)+1);
            if (!bays.has(key)) bays.set(key,[]);
            bays.get(key).push(b);
        }
        let selected;
        for (const [bay,items] of bays) {
            for (let start=0;start<items.length;start+=8) {
                const group=items.slice(start,start+8);
                const row=el("div","","coachRow");
                const side=group.findIndex(b=>["R","P","SL","SU"].includes(b.berthCode));
                const gap=side>0?side:Math.ceil(group.length/2);
                const columns=group.map(()=>"minmax(0,1fr)");
                columns.splice(gap,0,"1.2fr");
                row.style.gridTemplateColumns=columns.join(" ");
                group.forEach((b,i)=>{
                    if (i===gap) row.append(el("small",bay));
                    const state=berthState(b);
                    counts[state]++;
                    const button=el("button",String(b.berthNumber??"–"),"coachSeat "+state);
                    button.type="button";
                    button.title="Berth "+b.berthNumber+" · "+(b.berthCode||"—")+" · "+labels[state];
                    button.setAttribute("aria-label",button.title);
                    button.setAttribute("aria-pressed","false");
                    button.append(el("small",(b.berthCode||"–")+" · "+labels[state][0]));
                    button.onclick=()=>{
                        selected?.setAttribute("aria-pressed","false");
                        selected=button;
                        button.setAttribute("aria-pressed","true");
                        info.replaceChildren(el("b",coach.coach+" · "+button.title));
                        if (!b.segments?.length) info.append(el("small","No segments reported."));
                        for (const part of b.segments??[]) info.append(el("small",
                            (part.from||"—")+" → "+(part.to||"—")+" · "+
                            (part.occupied==null?"Unknown":part.occupied?"Occupied":"Vacant")+(part.quota?" · "+part.quota:"")));
                    };
                    row.append(button);
                });
                map.append(row);
            }
        }
        for (const state of Object.keys(labels)) legend.append(el("span",labels[state]+"  "+counts[state],state));
    }
    choose.value="0";
    choose.onchange=draw;
    draw();
}

if (typeof module !== "undefined") module.exports = { berthState, renderOccupancy, renderLiveRoute, loadSchedules, compareRows, available, matchesEndpoint };
else initialize();

function initialize() {
const $ = id => document.getElementById(id);
const icons = {
    layers: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
    signal: "M9 7a7 7 0 0 0 0 10m6 0a7 7 0 0 0 0-10M6 4a11 11 0 0 0 0 16m12 0a11 11 0 0 0 0-16M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
    train: "M5 5q0-3 7-3t7 3v11q0 2-2 2H7q-2 0-2-2zM5 11h14M12 4v7M8 15h1m6 0h1M9 18l-4 4m10-4 4 4",
    station: "M2 9l10-7 10 7H2zm3 3v7m5-7v7m4-7v7m5-7v7M2 22h20",
    pin: "M20 10q0 5-8 12-8-7-8-12a8 8 0 0 1 16 0M9 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
    ticket: "M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM8 12l3 3 5-6",
    track: "M9 3 4 21M15 3l5 18M6 6h12M4 12h16M2 19h20",
    compare: "M3 4h7v16H3zM14 4h7v16h-7zM3 9h7m4 0h7",
    storage: "M3 6a9 3 0 1 0 18 0 9 3 0 1 0-18 0v12a9 3 0 0 0 18 0V6M3 12a9 3 0 0 0 18 0",
    history: "M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2",
    book: "M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14",
    sliders: "M3 6h4m4 0h10M3 17h10m4 0h4M7 3h4v6H7zM13 14h4v6h-4z",
    play: "M6 4v16l13-8z",
    copy: "M9 9h11v12H9zM15 6V3H4v12h2",
    braces: "M9 3H7q-2 0-2 3v3q0 3-3 3 3 0 3 3v3q0 3 2 3h2M15 3h2q2 0 2 3v3q0 3 3 3-3 0-3 3v3q0 3-2 3h-2",
    code: "M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18",
    download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"
};
function icon(el, name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k,v] of Object.entries({width:17,height:17,viewBox:"0 0 24 24",stroke:"currentColor",
        fill:name === "play" ? "currentColor" : "none","stroke-width":1.8,"stroke-linejoin":"round",
        "stroke-linecap":"round","aria-hidden":true})) svg.setAttribute(k,v);
    const path = document.createElementNS(svg.namespaceURI,"path");
    path.setAttribute("d",icons[name]);
    svg.append(path);
    el.prepend(svg);
}
document.querySelectorAll("[data-icon]").forEach(el => icon(el,el.dataset.icon));

const el = (tag, text, css) => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (css) node.className = css;
    return node;
};
const output = $("output");
let data, controller, lastPath, timer;
function toast(text) {
    clearTimeout(timer);
    $("toast").textContent = text;
    $("toast").hidden = false;
    timer = setTimeout(() => $("toast").hidden = true, 2200);
}
async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast("Copied to clipboard"); }
    catch { toast("Clipboard unavailable"); }
}
function tabs(id, update) {
    const buttons = $(id).querySelectorAll("button");
    buttons.forEach(btn => btn.onclick = () => {
        buttons.forEach(b => b.classList.toggle("active", b === btn));
        update();
    });
}
const { mode, source } = $("form").elements;
const providers = Array.from(source,radio=>radio.value);
const version = () => $("endpointVersion").querySelector("input:checked")?.value ?? "";
const canRun = () => (!pnrSelected() || mode.value!=="request" || !!pnrProvider()) && (!reportSelected() || !!$("savedDate").value) && available($("endpoint").value, mode.value, version());
const search = $("endpointSearch");
const list = $("endpointList");
const select = $("endpoint");
const trainLookup = slug => ["coach-layout","average-train-delay","train-history","train-by-number","trains-by-name","trains-by-category","trains-between-stations","station-routes"].includes(slug);
const reservationSelected=()=>["train-fare","seat-availability"].includes(select.value);
const between=()=>["trains-between-stations","station-routes"].includes(select.value);
const useSaved=()=>select.value==="train-information" && mode.value==="combined" && $("savedSchedule").checked;
const routeInputs=["from","to","via","travelDate"];
const coach = () => select.value==="coach-layout";
const byCategory = () => select.value === "trains-by-category";
const byName = () => select.value === "trains-by-name";
const stationByName = () => select.value === "stations-by-name";
const stationSearch = () => select.value === "station-autocomplete";
const suggesting = () => stationSearch() || select.value === "train-autocomplete";
const station = () => ["station-amenities","live-station","station-by-code","station-location-on-map","station-timetable"].includes(select.value);
const queryInput = () => coach() ? (mode.value==="layout"?$("layout"):$("coachTrain")) : between() ? $("from") : byCategory() ? $("trainCategory") : stationByName() ? $("stationName") : station() ? $("stationCode") : stationSearch() ? $("stationQuery") : suggesting() ? $("suggestQuery") : byName() ? $("trainName") : $("number");
let active = -1;
function closePicker() {
    list.hidden = true;
    search.setAttribute("aria-expanded","false");
    search.removeAttribute("aria-activedescendant");
    search.value = select.selectedOptions[0].textContent;
}
function highlight(index) {
    const options = list.querySelectorAll('[role="option"]');
    if (!options.length) return;
    active = (index + options.length) % options.length;
    options.forEach((item,i)=>item.classList.toggle("focused",i === active));
    search.setAttribute("aria-activedescendant",options[active].id);
    options[active].scrollIntoView({block:"nearest"});
}
function openPicker(query = "") {
    list.replaceChildren();
    list.hidden = false;
    search.setAttribute("aria-expanded","true");
    search.removeAttribute("aria-activedescendant");
    let group;
    active = -1;
    for (const option of select.options) {
        if (!matchesEndpoint(option.value,query,option.dataset.alias || option.dataset.parameters)) continue;
        if (group !== option.parentElement.label) {
            group = option.parentElement.label;
            list.append(el("div",group,"group"));
        }
        const item = el("div",option.textContent,"choice");
        const enabled = available(option.value,"combined") || available(option.value,"request");
        item.id = "choice-" + option.value;
        item.setAttribute("role","option");
        item.setAttribute("aria-selected",String(option.selected));
        const state = enabled ? "Available" : "Not available";
        item.setAttribute("aria-label",option.textContent + ", " + state);
        item.title = state;
        item.prepend(el("span","","availability" + (enabled ? "" : " offline")));
        item.onclick = ()=>{
            select.value = option.value;
            closePicker();
            refresh();
        };
        list.append(item);
    }
    if (!list.children.length) list.append(el("div","No matching endpoints","summary"));
    list.scrollTop = 0;
    if (query) highlight(0);
}
search.onfocus = () => { openPicker(); search.select(); };
search.onclick = () => { if (list.hidden) openPicker(); search.select(); };
search.oninput = event => { event.stopPropagation(); openPicker(search.value); };
search.onkeydown = event => {
    if (event.key === "Escape") { closePicker(); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (list.hidden) openPicker();
        highlight(event.key === "ArrowDown" ? active+1 : active < 0 ? -1 : active-1);
    }
    if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        if (list.hidden) openPicker();
        else list.querySelector(".focused")?.click();
    }
};
list.onmousedown = event => event.preventDefault();
search.onblur = closePicker;
$("toggleEndpoints").onmousedown = event => event.preventDefault();
$("toggleEndpoints").onclick = ()=>{
    if (!list.hidden) closePicker();
    else { search.focus(); openPicker(); search.select(); }
};
const preset = new URLSearchParams(location.search);
const liveSource = $("form").elements.namedItem("liveSource");
const liveProviders = Array.from(liveSource,r=>r.value);
const liveSelected = ()=>select.value==="live-train-status";
const board = $("form").elements.namedItem("board");
const weekly = ()=>mode.value === "request" && ["eTrain","ConfirmTKT"].includes(board.value);
if (trainLookup(preset.get("endpoint")) && preset.get("endpoint")!=="coach-layout") preset.set("mode","request");
if (preset.get("mode") === "fallback") preset.set("mode","seqential");
const saved = preset.has("endpoint") && !history.state?.railData ? {} : railSession.saved;
const pnrSelected=()=>select.value==="pnr-status";
const pnrProvider=()=>$("pnrProviders").querySelector("input:checked:not(:disabled)")?.value;
let privateTimer;
function clearPrivate() {
    clearTimeout(privateTimer);
    $("pnrNumber").value="";
    if (lastPath?.startsWith("/api/v1/pnr-status")) {
        controller?.abort();
        data=null;
        lastPath=null;
        output.replaceChildren();
        $("metrics").replaceChildren();
    }
}
$("pnrClear").onclick=()=>{clearPrivate();render();};
window.addEventListener("pagehide",clearPrivate);
const chartSelected=()=>select.value==="reservation-chart";
const chartInputs={boardingStation:"chartStation",date:"chartDate",class:"chartClass",coach:"chartCoach",chart:"chartType"};
for (const [key,id] of Object.entries(chartInputs))
    $(id).value=saved.chartFields?.[key] ?? (preset.get("endpoint")==="reservation-chart"?preset.get(key):null) ?? $(id).value;
const reservationProvider=$("form").elements.namedItem("reservationProvider");
const chosenProvider=saved.reservationProvider ?? preset.get("provider");
reservationProvider.value=Array.from(reservationProvider).some(r=>r.value===chosenProvider)?chosenProvider:"IndianRailways";
const undatedFare=()=>select.value==="train-fare" && reservationProvider.value!=="IndianRailways";
const coachProvider=$("form").elements.namedItem("coachProvider");
coachProvider.value=saved.coachProvider ?? (coach() ? preset.get("provider") : null) ?? "NTES";
if (preset.get("endpoint")==="coach-layout" && !saved.coachProvider)
    coachProvider.value=preset.get("provider") || "NTES";
$("coachTrain").value=saved.coachTrain ?? (preset.get("endpoint")==="coach-layout"?preset.get("trainNo"):null) ?? "12010";
$("coachDate").value=saved.coachDate ?? (preset.get("endpoint")==="coach-layout"?preset.get("date"):null) ?? "";
$("layout").value=saved.layout ?? preset.get("layout") ?? "SL-72";
$("seat").value=saved.seat ?? preset.get("seat") ?? "";
$("savedSchedule").checked=saved.savedSchedule ?? (preset.get("saved")==="1");
$("fareClass").value=saved.fareClass ?? preset.get("class") ?? "3A";
$("fareQuota").value=saved.fareQuota ?? preset.get("quota") ?? "GN";
for (const id of routeInputs) {
    const value=saved.routeInputs?.[id] ?? preset.get(id==="travelDate"?"date":id);
    if (value!=null) $(id).value=value;
}
$("swapStations").onclick=()=>{
    [$("from").value,$("to").value]=[$("to").value,$("from").value];
    refresh();
};
$("showCode").href = "#code-examples";
if (saved.endpoint && [...select.options].some(option=>option.value === saved.endpoint)) {
    select.value = saved.endpoint;
    mode.value = saved.mode === "fallback" ? "seqential" : saved.mode;
    source.value = saved.source;
    $("number").value = saved.number;
    $("resultCount").value = saved.count ?? 10;
    liveSource.value=saved.liveSource || "NTES";
    $("liveDate").value=saved.liveDate || "";
    board.value = saved.board || "NTES";
    $("journeyDate").value = saved.date ?? "";
    $("liveTo").value=saved.liveTo ?? "";
    $("liveHours").value=saved.liveHours ?? "8";
    $("liveMinutes").value=saved.liveMinutes ?? "0";
    $("stationCode").value = saved.stationCode ?? "ASN";
    $("stationName").value = saved.stationName ?? "Delhi";
    $("stationQuery").value = saved.stationQuery ?? "NDLS";
    $("suggestQuery").value = saved.query ?? "208";
    $("trainCategory").value = saved.trainCategory ?? "rajdhani";
    $("trainName").value = saved.trainName ?? "bbs";
    data = saved.data;
    lastPath = saved.lastPath;
    $("section").selectedIndex = saved.section;
    $("diffOnly").checked = saved.diff;
    for (const id of ["languages","views"]) {
        for (const button of $(id).children) button.classList.toggle("active",button.textContent === saved[id]);
    }
    if (data) $("metrics").replaceChildren(...saved.metrics.map(text=>el("span",text)));
} else if (available(preset.get("endpoint"), preset.get("mode")) || preset.get("endpoint")==="train-by-number") {
    select.value = preset.get("endpoint");
    mode.value = preset.get("mode") || "request";
    source.value = providers.includes(preset.get("provider")) ? preset.get("provider") : "NTES";
    if (/^\d{5}$/.test(preset.get("trainNo"))) $("number").value = preset.get("trainNo");
    if (select.value === "station-timetable") board.value = Array.from(board).some(r=>r.value === preset.get("provider")) ? preset.get("provider") : "NTES";
    if (liveSelected()) {
        liveSource.value=liveProviders.includes(preset.get("provider")) ? preset.get("provider") : "NTES";
        $("liveDate").value=preset.get("date") || "";
    }
    if (!liveSelected() && preset.has("date") && select.value!=="train-history") $("journeyDate").value = preset.get("date");
    if (preset.get("endpoint")==="live-station") {
        $("liveTo").value=(preset.get("to") || "").slice(0,5);
        $("liveHours").value=preset.get("hours") ?? "8";
        $("liveMinutes").value=preset.get("minutes") ?? "0";
    }
    if (preset.has("stationCode")) $("stationCode").value = preset.get("stationCode").slice(0,5);
    if ((suggesting() || stationByName()) && preset.has("query")) queryInput().value = preset.get("query").slice(0,160);
    if (preset.has("count")) $("resultCount").value = preset.get("count");
    if (byCategory() && preset.has("category")) $("trainCategory").value = preset.get("category");
    if (preset.get("trainName")) $("trainName").value = preset.get("trainName").slice(0,160);
}
closePicker();
function showUsage(successes) {
    $("countMessage").textContent = Math.ceil(successes / 10) + "× API usage · " + successes +
        " successful results · 1× per block of 10. Failed lookups are free.";
}
function countQuery() {
    return "?count=" + $("resultCount").valueAsNumber;
}
const historical = ()=>["train-history","average-train-delay"].includes(select.value);
const isHistory = ()=>select.value==="train-history";
$("historyDate").value = saved.historyDate ?? (preset.get("endpoint")==="train-history" ? preset.get("date") || "" : "");
const dailyReport = slug=>["fog-affected-trains","cancelled-trains"].includes(slug);
const reportSelected = ()=>dailyReport(select.value);
function endpoint() {
    if (pnrSelected()) return "/api/v1/pnr-status/request/"+(mode.value==="combined" ? "Consensus" : mode.value==="seqential" ? "Sequential" : pnrProvider() ?? ":provider");
    if (chartSelected()) {
        const params=new URLSearchParams();
        for (const [key,id] of Object.entries(chartInputs))
            if (key!=="boardingStation" && $(id).value) params.set(key,$(id).value.toUpperCase());
        return "/api/v1/reservation-chart/"+encodeURIComponent($("number").value)+"/"+
            encodeURIComponent($("chartStation").value.toUpperCase())+(params.size?"?"+params:"");
    }
    if (select.value==="live-train-map") return "/api/v1/live-train-map";
    if (liveSelected()) return "/api/v1/"+select.value+"/request/"+(mode.value==="seqential"?"Sequential":liveSource.value)+
        "/"+encodeURIComponent($("number").value)+(!(mode.value==="request" && liveSource.value==="WhereIsMyTrain") && $("liveDate").value?"?date="+$("liveDate").value:"");
    if (isHistory()) return "/api/v1/train-history/"+encodeURIComponent($("number").value.trim())+
        ($("historyDate").value ? "?date="+$("historyDate").value : "");
    if (useSaved()) return "/api/v1/train-information/database/Consensus/"+encodeURIComponent($("number").value);
    if (reservationSelected()) {
        const params=new URLSearchParams({class:$("fareClass").value,quota:$("fareQuota").value});
        if (!undatedFare() && $("travelDate").value) params.set("date",$("travelDate").value);
        return "/api/v1/"+select.value+"/request/"+reservationProvider.value+"/" +["number","from","to"].map(id=>encodeURIComponent($(id).value.toUpperCase())).join("/")+"?"+params;
    }
    if (between()) {
        const params=new URLSearchParams();
        if ($("via").value) params.set("via",$("via").value.toUpperCase());
        if ($("travelDate").value) params.set("date",$("travelDate").value);
        return "/api/v1/"+select.value+"/"+["from","to"].map(id=>encodeURIComponent($(id).value.toUpperCase())).join("/")+(params.size?"?"+params:"");
    }
    if (reportSelected()) return "/api/v1/"+select.value+"?date="+$("savedDate").value;
    if (select.value === "station-timetable") {
        const name = mode.value === "combined" ? "Consensus" : mode.value === "seqential" ? "Sequential" : board.value;
        return "/api/v1/station-timetable/request/"+name+"/"+encodeURIComponent(queryInput().value.toUpperCase())+
            (!weekly() && $("journeyDate").value ? "?date="+$("journeyDate").value : "");
    }
    if (select.value==="live-station") {
        const params=new URLSearchParams({hours:$("liveHours").value});
        if (Number($("liveMinutes").value)) params.set("minutes",$("liveMinutes").value);
        if ($("liveTo").value) params.set("to",$("liveTo").value.toUpperCase());
        return "/api/v1/live-station/"+encodeURIComponent(queryInput().value.toUpperCase())+"?"+params;
    }
    if (["station-by-code","station-location-on-map"].includes(select.value)) return "/api/v1/"+select.value+"/" + encodeURIComponent(queryInput().value.toUpperCase());
    if (station()) return "/api/v1/station-amenities/request/RailDrishti/" + encodeURIComponent(queryInput().value.toUpperCase());
    if (suggesting() || stationByName()) return "/api/" + version() + "/" + select.value + "/" + encodeURIComponent(queryInput().value.trim()) + countQuery();
    if (coach() && mode.value==="request") return "/api/v1/coach-layout/request/"+coachProvider.value+"/"+
        encodeURIComponent($("coachTrain").value)+(coachProvider.value==="NTES" && $("coachDate").value?"?date="+$("coachDate").value:"");
    if (coach()) return "/api/v1/coach-layout/"+$("layout").value+($("seat").value?"?seat="+encodeURIComponent($("seat").value):"");
    if (trainLookup(select.value)) return "/api/" + version() + "/" + select.value + "/" + encodeURIComponent(queryInput().value.trim()) + (byName() || byCategory() ? countQuery() : "");
    const provider = mode.value === "combined" ? "Consensus" : mode.value === "seqential" ? "Seqential" : source.value;
    return "/api/" + version() + "/" + select.value + "/request/" + provider + "/" + encodeURIComponent(queryInput().value.trim());
}
function status(id, enabled) {
    $(id).textContent = enabled ? "Available" : "Not available";
    $(id).classList.toggle("offline", !enabled);
}
function refresh() {
    const auto = suggesting() || stationByName() || byCategory();
    if (!pnrSelected() && !$("pnrFields").hidden) clearPrivate();
    $("pnrFields").hidden=!pnrSelected();
    $("pnrProviders").hidden=!pnrSelected() || mode.value!=="request";
    $("pnrFields").disabled=!pnrSelected() || !canRun() || !!controller;
    $("pathBar").querySelector("b").textContent=pnrSelected()?"POST":"GET";
    $("chartFields").hidden=!chartSelected();
    $("chartFields").disabled=!chartSelected() || !!controller;
    const fare=reservationSelected();
    $("fareFields").hidden=!fare;
    for (const id of ["fareClass","fareQuota"]) $(id).disabled=!fare || !!controller;
    $("routeFields").hidden=!between() && !fare;
    for (const id of [...routeInputs,"swapStations"]) $(id).disabled=$("routeFields").hidden || !!controller;
    $("via").closest("label").hidden=fare;
    $("routeFields").querySelector("small").textContent=fare
        ? "Leave the date blank to use today’s date in India."
        : "Leave the date blank for all weekly services. Results depend on saved schedules.";
    $("reservationField").hidden=!fare;
    $("reservationField").disabled=!fare || !!controller;
    $("travelDate").closest("label").hidden=undatedFare();
    $("routeFields").querySelector("small").hidden=undatedFare();
    if (undatedFare()) $("travelDate").disabled=true;
    if (fare) {
        $("via").disabled=true;
        const provider=reservationProvider.value;
        const indian=provider==="IndianRailways";
        const tatkal=provider==="ConfirmTKT" && !undatedFare();
        for (const opt of $("fareQuota").options)
            opt.disabled=!indian && opt.value!=="GN" && !(tatkal && opt.value==="TQ");
        if ($("fareQuota").selectedOptions[0]?.disabled) $("fareQuota").value="GN";
        $("fareHint").textContent=indian ? "Indian Railways may prompt for a CAPTCHA on the server."
            : undatedFare() ? "Normal fare for the full route only · General quota · No journey date"
            : tatkal ? "General or Tatkal · Calendar starts on the selected date."
            : "Full route only · General quota · Dates shown from the selected day.";
    }
    $("travelDate").min=fare ? new Date(Date.now()+19800000).toISOString().slice(0,10) : "";
    const national=select.value==="live-train-map";
    $("nationalHint").hidden=!national;
    $("layoutMode").hidden=!coach();
    if (!coach() && mode.value==="layout") mode.value="request";
    const seatMap=coach() && mode.value==="layout";
    $("coachProviders").hidden=$("coachTrainField").hidden=!coach() || seatMap;
    $("coachTrain").disabled=$("coachTrainField").hidden || !!controller;
    $("coachDateField").hidden=$("coachTrainField").hidden || coachProvider.value!=="NTES";
    $("coachDate").disabled=$("coachDateField").hidden || !!controller;
    for (const id of ["layout","seat"]) {
        $(id+"Field").hidden=!seatMap;
        $(id).disabled=!seatMap || !!controller;
    }
    $("seat").max=$("layout").value.split("-")[1];
    $("categoryField").hidden = !byCategory();
    $("trainCategory").disabled = !byCategory() || !!controller;
    $("stationNameField").hidden = !stationByName();
    $("stationName").disabled = !stationByName() || !!controller;
    const timetable = select.value === "station-timetable";
    $("liveDateField").hidden=national || !liveSelected() || (mode.value==="request" && liveSource.value==="WhereIsMyTrain");
    $("liveDate").disabled=$("liveDateField").hidden || !!controller;
    const indiaNow=Date.now()+19800000;
    $("liveDate").max=new Date(indiaNow).toISOString().slice(0,10);
    $("liveDate").min=new Date(indiaNow-4*86400000).toISOString().slice(0,10);
    $("boardField").hidden = !timetable || mode.value !== "request";
    $("endpointType").querySelector('[value="combined"] + span').lastChild.textContent = timetable || pnrSelected() ? "Consensus" : "Combined";
    $("endpointType").querySelector('[value="seqential"] + span').lastChild.textContent = pnrSelected() || timetable || liveSelected() ? "Sequential" : "Seqential";
    const yesterday = $("journeyDate").value && $("journeyDate").value < new Date(Date.now()+330*60000).toISOString().slice(0,10);
    $("combinedUsage").lastChild.textContent = pnrSelected() ? "Consensus · 7× API usage" : timetable ? "Consensus · "+(yesterday ? 3 : 4)+"× API usage" : "Consensus · 5x API Usage";
    $("historyField").hidden = !isHistory();
    $("historyDate").disabled = !isHistory() || !!controller;
    $("historyDate").max = new Date(Date.now()+330*60000).toISOString().slice(0,10);
    $("savedDateField").hidden = !reportSelected();
    $("savedDate").disabled = !reportSelected() || !!controller || !$("savedDate").value;
    $("dateField").hidden = !timetable || weekly();
    $("journeyDate").disabled = $("dateField").hidden || !!controller;
    for (const id of ["liveTo","liveHours","liveMinutes"]) {
        $(id+"Field").hidden=select.value!=="live-station";
        $(id).disabled=$(id+"Field").hidden || !!controller;
    }
    if (!$("liveHours").value) $("liveHours").value="8";
    if ($("liveHours").value==="8") {
        $("liveMinutes").value="0";
        $("liveMinutes").disabled=true;
    }
    const amenities = station();
    $("stationField").hidden = !amenities;
    $("stationCode").disabled = !amenities || !!controller;
    $("compareTab").hidden = pnrSelected() || chartSelected() || fare || select.value==="live-train-map" || coach() || liveSelected() || historical() || between() || reportSelected() || auto || amenities;
    const individual = pnrSelected() || chartSelected() || fare || national || reportSelected() || (amenities && !timetable) || auto || trainLookup(select.value);
    $("requestLabel").lastChild.textContent = (coach() || fare || pnrSelected()) ? "Live Provider" : individual ? "Default" : timetable ? "Live Provider" : "Live provider";
    $("stationQueryField").hidden = !stationSearch();
    $("stationQuery").disabled = !stationSearch() || !!controller;
    $("suggestField").hidden = !suggesting() || stationSearch();
    $("suggestQuery").disabled = !suggesting() || stationSearch() || !!controller;
    const combined = $("endpointType").querySelector('[value="combined"]');
    combined.closest("label").hidden = !available(select.value,"combined");
    $("endpointType").querySelector('[value="seqential"]').closest("label").hidden = !available(select.value,"seqential");
    if ((!available(select.value,"combined") && mode.value === "combined") || (mode.value === "seqential" && !available(select.value,"seqential"))) mode.value = "request";
    const versions = [...$("endpointVersion").querySelectorAll("input")].filter(radio=>{
        const supported = available(select.value, mode.value, radio.value);
        radio.closest("label").hidden = !supported;
        return supported;
    });
    $("endpointVersion").hidden = !versions.length;
    if (versions.length && !versions.some(r=>r.checked)) versions[0].checked = true;
    const enabled = canRun();
    status("endpointStatus", Array.from(mode).some(r=>available($("endpoint").value,r.value)));
    status("typeStatus", enabled);
    $("run").disabled = !enabled;
    $("number").disabled = pnrSelected() || national || coach() || between() || reportSelected() || amenities || auto || byName() || !enabled || !!controller;
    $("trainName").disabled = !byName() || !enabled || !!controller;
    const count = $("resultCount");
    $("countField").hidden = !auto && !byName();
    $("countUsage").hidden = !byName() && !stationByName() && !byCategory();
    count.disabled = (!auto && !byName()) || !enabled || !!controller;
    $("countMessage").textContent = count.validity.valid
        ? "Up to " + Math.ceil(count.valueAsNumber / 10) + "× API usage · 1× per 10 successful results, rounded up. Failed lookups are free."
        : "Enter a whole number from 1 to 100.";
    if ((byName() || stationByName() || byCategory()) && lastPath === endpoint() && data) showUsage(data.data?.count ?? 0);
    $("seqentialMessage").textContent = pnrSelected() ? "Sequential · Fastest first · Up to 7× API usage" : liveSelected() ? "Sequential · Up to "+($("liveDate").value?3:4)+"× API usage" : timetable ? "Sequential · Up to "+(yesterday ? 1 : $("journeyDate").value ? 2 : 4)+"× API usage" : "Seqential · Up to 5× API usage";
    $("seqentialUsage").hidden = !enabled || mode.value !== "seqential";
    $("nameField").hidden = !byName();
    $("trainField").hidden = pnrSelected() || national || coach() || between() || reportSelected() || amenities || auto || byName() || !enabled;
    const examples = seatMap ? ["SL-72","2A-54","CC-78"] : coach() ? ["12010","12801","12345"] : byCategory() ? ["rajdhani","superfast","jan-shatabdi"] : timetable ? ["ST","HWH","NDLS"] : amenities ? ["ASN","NDLS","HWH"] : stationByName() ? ["Delhi","Howrah","Mumbai"] : stationSearch() ? ["NDLS","Delhi","Howrah"] : auto ? ["208","puri","bbs"] : byName() ? ["bbs","rajdhani","duronto"] : ["12345","12002","22436"];
    $("examples").querySelectorAll("button").forEach((b,i)=>b.textContent=examples[i]);
    $("liveField").hidden=!liveSelected() || mode.value!=="request";
    $("provider").hidden = liveSelected() || timetable || individual || mode.value !== "request" || !enabled;
    $("savedScheduleField").hidden=select.value!=="train-information" || mode.value!=="combined";
    $("savedSchedule").disabled=$("savedScheduleField").hidden || !!controller;
    if (useSaved()) $("combinedUsage").lastChild.textContent="Saved Consensus · 1× API usage · No provider calls";
    $("combinedUsage").hidden = !enabled || mode.value !== "combined";
    for (const id of ["examples","pathBar"]) $(id).hidden = !enabled || ((pnrSelected() || national || between() || reportSelected()) && id==="examples");
    if (!enabled) {
        if (reportSelected() && !window.railSyncStatus) return;
        $("notice").hidden = false;
        const plan = select.selectedOptions[0].dataset;
        $("notice").textContent = plan.example
            ? "Planned · " + plan.parameters + " Example: /api/v1/" + select.value + plan.example
            : reportSelected() ? ($("savedDate").options[0]?.textContent || "Loading saved dates…") : "This endpoint is not implemented yet.";
        $("metrics").replaceChildren();
        data = null;
        render();
        return;
    }
    $("notice").hidden = true;
    const path = endpoint();
    $("url").textContent = path;
    if (!controller && (!data || lastPath !== path)) {
        data = null;
        $("metrics").replaceChildren();
        render();
    }
}
let suggestionTimer, suggestionRequest;
function updateSuggestions() {
    clearTimeout(suggestionTimer);
    suggestionRequest?.abort();
    const list = $(stationSearch() ? "stationSuggestions" : "trainSuggestions");
    list.replaceChildren();
    if (!suggesting() || !queryInput().value.trim() || !$("resultCount").validity.valid) return;
    const path = endpoint();
    suggestionTimer = setTimeout(async () => {
        const request = suggestionRequest = new AbortController();
        try {
            const preview = "/playground/suggestions/" + select.value + "/" + encodeURIComponent(queryInput().value.trim()) + countQuery();
            const response = await fetch(preview,{signal:request.signal});
            if (!response.ok) return;
            const {data} = await response.json();
            if (request.signal.aborted || endpoint() !== path) return;
            if (data.stations) {
                for (const row of data.stations) list.append(new Option(row.stationName,row.stationCode));
                return;
            }
            for (const train of data.trains) list.append(new Option(train.trainName,train.trainNo));
        } catch {
            // The explicit Run action displays request errors.
        }
    },250);
}
$("form").oninput = event => {
    if (event.target.id==="pnrNumber" && data && pnrSelected()) {
        data=null;
        render();
    }
    if (["stationQuery","suggestQuery","resultCount"].includes(event.target.id)) updateSuggestions();
    $("number").value = $("number").value.replace(/\D/g,"");
    refresh();
};
$("examples").onclick = e => {
    if (e.target.matches("button")) {
        queryInput().value = e.target.textContent;
        refresh();
    }
};
function jsonView() {
    if (data?.data?.lastSweepAt) {
        output.replaceChildren(el("pre",JSON.stringify(data,null,2)));
        return;
    }
    const fragment = document.createDocumentFragment();
    const tokens = /"(?:\\.|[^"\\])*"|true|false|null|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi;
    JSON.stringify(data,null,2).split("\n").forEach((line,index) => {
        const row = el("span","","line");
        row.dataset.n = index+1;
        let end = 0;
        for (const match of line.matchAll(tokens)) {
            const text = match[0];
            row.append(line.slice(end, match.index));
            end = match.index + text.length;
            row.append(el("span",text,line[end] === ":" ? "key" : text.startsWith('"') ? "string" : "literal"));
        }
        row.append(line.slice(end));
        fragment.append(row);
    });
    output.replaceChildren(fragment);
}
function disruptionPreview(box,{scan,summary,data:groups}) {
    box.classList.add("disruptions");
    const types = [
        ["fullyCancelled","Fully cancelled","full"],
        ["partiallyCancelled","Partially cancelled","partial"],
        ["diverted","Diverted","diverted"],
        ["rescheduled","Rescheduled","delayed"]
    ];
    const heading = el("div","","impactHead");
    const date = new Date(scan.journeyDate.split("-").reverse().join("-"));
    heading.append(el("h3",summary.total.toLocaleString("en-IN")+" affected trains"),
        el("time",date.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short",year:"numeric",timeZone:"UTC"})));
    const coverage = el("div","","coverage");
    const progress = el("progress","");
    progress.max = scan.totalCandidates || 1;
    progress.value = scan.checked;
    progress.setAttribute("aria-label","Scan progress");
    coverage.append(el("span",scan.checked.toLocaleString("en-IN")+" of "+scan.totalCandidates.toLocaleString("en-IN")+" checked"),
        progress,el("span",scan.complete?"Complete":scan.failed?scan.failed+" failed":"Partial scan",scan.complete?"ok":"warn"));
    const filters = el("div","","impactFilters");
    const tools = el("div","","impactTools");
    const search = el("input","");
    search.type="search";
    search.placeholder="Search train number, name or station";
    search.setAttribute("aria-label",search.placeholder);
    const reset = el("button","All updates");
    reset.type="button";
    const count = el("div","","impactCount");
    count.setAttribute("role","status");
    const list = el("div","","impactList");
    let active = "";
    const station = point=>[point?.name,point?.code && "("+point.code+")"].filter(Boolean).join(" ");
    const route = (from,to)=>[station(from),station(to)].filter(Boolean).join(" → ");
    const entries = types.flatMap(([key,label,color])=>{
        const button = el("button","",color);
        button.type="button";
        button.dataset.group=key;
        button.append(el("b",String(summary[key])),el("span",label));
        button.onclick=()=>{ active=active===key?"":key; draw(); };
        filters.append(button);
        return groups[key+"Trains"].map(row=>{
            const path = route(row.route?.source,row.route?.destination);
            const segment = row.diversion || row.cancelledSegment;
            const affected = route(segment?.from,segment?.to);
            const times = [row.originalStart,row.revisedDeparture].filter(Boolean).join(" → ");
            const detail = affected ? (row.diversion?"Diverted between ":"Cancelled between ")+affected :
                times ? times+(row.rescheduleMins!=null?" · "+row.rescheduleMins+" min late":"") : "";
            const text=[row.trainNo,row.trainName,path,detail,row.message].join(" ").toLowerCase();
            return {key,label,color,row,path,detail,text};
        });
    }).sort((a,b)=>a.row.trainNo.localeCompare(b.row.trainNo));
    function draw() {
        const term=search.value.trim().toLowerCase();
        for (const button of filters.children) button.setAttribute("aria-pressed",String(active===button.dataset.group));
        reset.setAttribute("aria-pressed",String(!active));
        const matches=entries.filter(item=>(!active || item.key===active) && item.text.includes(term));
        const distinct=new Set(matches.map(item=>item.row.trainNo)).size;
        count.textContent=matches.length+" update"+(matches.length===1?"":"s")+" · "+distinct+" distinct train"+(distinct===1?"":"s");
        list.replaceChildren();
        for (const {row,label,color,path,detail} of matches) {
            const card=el("details","","impactRow "+color);
            const line=el("summary","");
            const name=el("div","","impactName");
            name.append(el("code",row.trainNo),el("b",row.trainName || "Name unavailable"),el("span",label));
            line.append(name);
            if (path) line.append(el("div",path,"impactRoute"));
            if (detail) line.append(el("div",detail,"impactDetail"));
            card.append(line);
            for (const value of [row.reason,row.message,row.reportedAt && "Reported "+row.reportedAt]) {
                if (value) card.append(el("p",value));
            }
            list.append(card);
        }
        if (!matches.length) list.append(el("p",term?"No matches. Try another train or station.":"No updates in this category."));
    }
    reset.onclick=()=>{active="";search.value="";draw();};
    search.oninput=draw;
    tools.append(search,reset);
    box.append(heading,coverage,filters,tools,count,list);
    draw();
}

let disposeMap;
function render() {
    disposeMap?.();
    disposeMap=null;
    output.closest(".response").classList.toggle("empty", !data);
    $("copy").disabled = $("download").disabled = !data || pnrSelected();
    output.scrollTop = output.scrollLeft = 0;
    if (!data) {
        output.replaceChildren(el("div",!canRun() ? "Select an available endpoint to run a request." :
            controller ? (pnrSelected() ? "Checking PNR status…" : reservationSelected() && reservationProvider.value==="IndianRailways" ? "Checking availability. If Indian Railways opens a CAPTCHA on the server, enter the answer there." : "Fetching data…") : "Run a request to see the response.","summary"));
        return;
    }
    if ($("views").querySelector(".active").textContent === "JSON") return jsonView();
    const box = el("div","","summary");
    output.replaceChildren(box);
    if (!data.success) {
        box.append(el("h3",data.error.code),el("p",data.error.message));
        return;
    }
    if (select.value==="live-train-map") {
        disposeMap=renderNationwideMap(box,data.data,el);
        return;
    }
    if (pnrSelected()) {
        const booking=data.data;
        let d=booking;
        if (booking.provider==="IndianRailways") {
            d={
                provider:booking.provider,trainNo:booking.train.number,trainName:booking.train.name,
                journeyDate:booking.journey.dateOfJourney,class:booking.journey.class,chartStatus:booking.chart.status,
                from:booking.journey.source.code,to:booking.journey.destination.code,boardingStation:booking.journey.boardingPoint.code,
                passengers:booking.passengers.map((p,i)=>({
                    number:i+1,current:{...p.current,berthType:p.current.berthCode},booking:{...p.booking,berthType:p.booking.berthCode}
                }))
            };
        } else if (booking.provider==="PaytmTickets") {
            d={...booking,trainNo:booking.trainNumber,class:booking.travelClass,
                chartStatus:booking.chartPrepared===null ? null : booking.chartPrepared ? "Chart prepared" : "Chart not prepared",
                boardingStation:booking.boardingStation.name || booking.boardingStation.code,
                to:booking.reservationUpto.name || booking.reservationUpto.code,
                passengers:booking.travellers.map(p=>({number:p.number,booking:{status:p.bookingStatus,berthNo:p.bookingBerth},
                    current:{status:p.currentStatus,berthNo:p.currentBerth}}))};
        } else if (booking.provider==="MMT") {
            d={provider:booking.provider,trainNo:booking.train.number,trainName:booking.train.name,
                journeyDate:booking.trip.departure,class:booking.trip.travelClass,
                chartStatus:booking.chartPrepared===null ? null : booking.chartPrepared ? "Chart prepared" : "Chart not prepared",
                boardingStation:booking.trip.boarding.name || booking.trip.boarding.code,
                to:booking.trip.destination.name || booking.trip.destination.code,
                passengers:booking.passengers.map(p=>({number:p.number,booking:{status:p.booked},current:{status:p.current,berthType:p.berth}}))};
        } else if (booking.provider==="RailMitra") {
            d={provider:booking.provider,trainNo:booking.trainNumber,trainName:booking.trainName,
                journeyDate:booking.boarding.date,chartStatus:booking.chartLabel,
                boardingStation:booking.boarding.name,to:booking.destination.name,
                passengers:booking.passengerStatus.map(p=>({number:p.number,booking:{status:p.booked},current:{status:p.current}}))};
        } else if (booking.provider==="ConfirmTKT") {
            d={...booking,journeyDate:booking.doj,class:booking.travelClass,
                chartStatus:booking.chartPrepared===null ? null : booking.chartPrepared ? "Chart prepared" : "Chart not prepared",
                boardingStation:booking.boardingPoint,
                passengers:booking.passengerStatus.map(p=>({number:p.passenger,
                    booking:{status:p.bookingStatus},current:{status:p.currentStatus}}))};
        } else if (booking.provider==="eRail") {
            d={provider:booking.provider,trainNo:booking.trainNumber,trainName:booking.trainName,
                journeyDate:booking.travelDate,class:booking.journeyClass,chartStatus:booking.chartStatus,
                from:booking.fromCode,to:booking.toCode,boardingStation:booking.boardingCode,
                passengers:booking.passengerStatuses.map(p=>({number:p.number,
                    booking:{status:p.booked},current:{status:p.current}}))};
        } else if (booking.provider==="redBus") {
            d={...booking,class:booking.travelClass,boardingStation:booking.boardingPoint,
                passengers:booking.passengers.map(p=>({number:p.number,booking:{status:p.bookingStatus},
                    current:{status:p.currentStatus,coach:p.coach,berthNo:p.berthNo,berthType:p.berthCode}}))};
        }
        box.append(el("h3",d.trainNo+" · "+(d.trainName||"Train")),el("p",[d.provider,d.journeyDate,d.class,d.chartStatus].filter(Boolean).join(" · ")),
            el("p",(d.boardingStation||d.from||"—")+" → "+(d.reservationUpto||d.to||"—")));
        if (d.provider==="Consensus") box.append(el("p","Sources · "+d.providers.join(", ")));
        const describe=p=>[p.status,p.coach,p.berthNo,p.berthType,p.disputed && "Providers disagree"].filter(Boolean).join(" · ")||"—";
        for (const p of d.passengers) {
            const row=el("article","","stationReport");
            row.append(el("b","Passenger "+p.number),el("span",describe(p.current)),el("small","Booked · "+describe(p.booking)));
            box.append(row);
        }
        return;
    }
    if (chartSelected()) {
        const d=data.data;
        box.append(el("h3",d.trainNo+" · "+d.trainName),el("p",d.from+" → "+d.to+" · "+d.trainStartDate+" · "+d.coachCount+" coaches"),
            el("small","Boarding "+d.boardingStation+" · Charting "+d.chartingStation+" · Next "+(d.nextChartingStation || "—")),
            el("p","First chart · "+(d.firstChartAt || "Pending")+" IST"),
            el("p","Second chart · "+(d.secondChartAt || "Pending")+" IST"));
        if (d.partial) box.append(el("p","Unavailable sections · "+d.unavailable.map(x=>(x.coach||x.class)+" "+x.section).join(", "),"bad"));
        if (d.coachDetails.length) renderOccupancy(box,d.coachDetails,el);
        else box.append(el("p","Enter a coach or ALL and run again to load the occupancy map."));
        box.append(el("h3","Chart "+d.chart+" · Vacant segments"),el("small","Vacancies apply only between the listed stations."));
        for (const v of d.vacancies) {
            const panel=el("details","","stationReport");
            panel.open=!d.coachDetails.length && d.vacancies.length===1;
            panel.append(el("summary",v.class+" · "+v.segmentCount+" segments"));
            for (const b of v.segments) panel.append(el("p",b.coach+" · Berth "+b.berthNumber+" · "+b.from+" → "+b.to));
            box.append(panel);
        }
        return;
    }
    if (select.value==="seat-availability") {
        const result=data.data;
        box.append(el("h3",result.trainNo+" · "+result.trainName),
            el("p",result.from+" → "+result.to+" · "+result.class+" · "+result.quota),
            el("small",(result.provider || "Indian Railways")+" · Requested "+result.date+" · "+result.count+" dates returned"));
        if (!result.count) box.append(el("p","No dates returned."));
        for (const entry of result.availability) {
            const row=el("article","","stationReport");
            const odds=entry.predictionPercentage;
            const prediction=entry.prediction ?? "No prediction";
            row.append(el("b",entry.date),el("span",entry.availabilityText),
                el("small",entry.status.replaceAll("_"," ")+" · "+entry.rawStatus+" · "+(entry.canBook?"Bookable":"Booking unavailable")));
            const estimate=prediction+(odds!=null && !prediction.includes("%") && entry.canBook?" · "+odds+"%":"");
            const source=entry.predictionProvider ? entry.predictionProvider+" estimate for "+entry.predictionFor+" · " : "";
            const mismatch=entry.predictionExactMatch===false;
            row.append(el("small",source+estimate+(mismatch?" · Different position from "+entry.availabilityText:""),
                mismatch?"stationDelay":""));
            box.append(row);
        }
        return;
    }
    if (reservationSelected()) {
        const quote=data.data;
        const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
        box.append(el("h3",quote.trainNo+" · "+quote.trainName),
            el("p",quote.from+" → "+quote.to+" · "+(quote.date || "Full route · normal fare")+" · "+quote.class+" · "+quote.quota),
            el("h2",money.format(quote.totalFare)));
        if (quote.distanceKm!=null) box.append(el("small",quote.distanceKm+" km · "+(quote.provider || "Indian Railways")));
        const stats=el("div","","stats");
        for (const [key,value] of Object.entries(quote.breakdown)) {
            if (value==null) continue;
            const item=el("div","");
            const label=key.replace(/[A-Z]/g,c=>" "+c.toLowerCase());
            item.append(el("small",label[0].toUpperCase()+label.slice(1)),el("div",money.format(value)));
            stats.append(item);
        }
        box.append(stats);
        return;
    }
    if (select.value==="live-station") {
        const {summary,trains}=data.data;
        box.append(el("h3",summary),el("small","NTES · Times in IST · * Estimated"));
        const line=(label,event)=>{
            const actual=event.actual || "—";
            const detail=[label+" "+actual+(event.estimated?"*":""),
                event.scheduled && "Scheduled "+event.scheduled,event.delay].filter(Boolean).join(" · ");
            return el("small",detail,event.delayed?"stationDelay":"");
        };
        const place=(code,name)=>name && name!==code ? name+" ("+code+")" : code || "—";
        for (const train of trains) {
            const row=el("article","","stationReport");
            row.append(el("b",train.trainNo+" · "+(train.trainName || "Unnamed train")),
                el("span",train.cancelled?"Cancelled":"PF "+(train.platform || "—")+(train.platformEstimated?"*":""),train.cancelled?"stationCancelled":""),
                el("small",place(train.source,train.sourceName)+" → "+place(train.dest,train.destName)),
                el("small",[train.runDate,train.trainType,train.classes && train.classes+(train.classesSource==="Consensus"?" (Consensus)":"")].filter(Boolean).join(" · ")),
                line("Arrival",train.arrival),line("Departure",train.departure));
            box.append(row);
        }
        return;
    }
    if (select.value === "station-location-on-map") {
        const {stationCode,stationName,coordinates,mapUrl}=data.data;
        box.append(el("h3",stationCode+" · "+stationName));
        if (!coordinates) {
            box.append(el("p","Coordinates are unavailable for this station."));
            return;
        }
        const {latitude:lat,longitude:lon}=coordinates;
        const stats=el("div","","stats");
        for (const [label,value] of [["Latitude",lat],["Longitude",lon]]) {
            const stat=el("div","");
            stat.append(el("small",label),el("div",String(value)));
            stats.append(stat);
        }
        const actions=el("div","","mapActions");
        const loadMap=el("button","Show map");
        loadMap.type="button";
        const link=el("a","Open in OpenStreetMap ↗");
        link.href=mapUrl;
        link.target="_blank";
        link.rel="noopener noreferrer";
        loadMap.onclick=()=>{
            const frame=el("iframe","","stationMap");
            frame.title="Map of "+stationName;
            frame.referrerPolicy="no-referrer";
            const bounds=[lon-0.012,lat-0.007,lon+0.012,lat+0.007].join(",");
            frame.src="https://www.openstreetmap.org/export/embed.html?"+new URLSearchParams({
                bbox:bounds,layer:"mapnik",marker:lat+","+lon
            });
            box.append(frame);
            loadMap.remove();
        };
        actions.append(loadMap,link);
        const attribution=el("small","Station data · DataMeet, Wikidata and ");
        const credit=el("a","© OpenStreetMap contributors");
        credit.href="https://www.openstreetmap.org/copyright";
        credit.target="_blank";
        credit.rel="noopener noreferrer";
        attribution.append(credit);
        box.append(stats,actions,attribution);
        return;
    }
    if (select.value === "station-amenities") {
        box.append(el("h3",$("stationCode").value.toUpperCase() + " · Station amenities"));
        const stats = el("div","","stats");
        for (const [key,value] of Object.entries(data.data)) {
            const label = key.replace(/([A-Z])/g," $1").replace(/^./,c=>c.toUpperCase());
            const stat = el("div","");
            const display = value == null ? "Unknown" : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
            stat.append(el("small",label),el("div",display));
            stats.append(stat);
        }
        box.append(stats);
        return;
    }
    if (data.data.provider && (data.data.coachPosition || data.data.coaches || data.data.sequence)) {
        const d=data.data;
        const cars=d.coachPosition || d.coaches || d.sequence.map((number,i)=>({number,position:i+1}));
        box.append(el("h3",[d.trainName || d.title || d.trainNo,d.provider].join(" · ")),
            el("small",[d.date,d.updatedAt,d.from && d.from+" → "+d.to,
                cars.length+" positions"+(d.coachPosition?" including engine":"")].filter(Boolean).join(" · ")));
        const strip=el("div","","formation");
        for (const car of cars) {
            const item=el("div","");
            item.append(el("small","#"+car.position),el("b",car.number));
            if (car.coachClass || car.seatMap) item.append(el("small",car.coachClass || car.seatMap));
            strip.append(item);
        }
        box.append(strip);
        return;
    }
    if (data.data.sections && data.data.coachClass) {
        const {sections,unit,capacity,className,variant,aisleAfter,selectedSeat}=data.data;
        const map=el("div","","coachMap");
        const summary=el("p","","coachSummary");
        const legend=new Map();
        const pick=(seat,section,button)=>{
            map.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed","false");
            button.setAttribute("aria-pressed","true");
            summary.textContent="No. "+seat.number+" · "+seat.label+" · "+unit+" "+section;
        };
        summary.setAttribute("aria-live","polite");
        summary.textContent="Select a seat to see its position.";
        for (const section of sections) {
            const row=el("div","","coachRow");
            row.style.gridTemplateColumns="repeat("+aisleAfter+",minmax(0,1fr)) 1.15fr repeat(2,minmax(0,1fr))";
            for (const [i,seat] of section.seats.entries()) {
                if (i===aisleAfter) row.append(el("small",unit+" "+section.number));
                legend.set(seat.type,seat.label);
                const button=el("button",seat.number,"coachSeat");
                button.type="button";
                button.title=seat.label;
                button.setAttribute("aria-label",seat.number+" "+seat.label);
                button.setAttribute("aria-pressed","false");
                button.append(el("small",seat.type));
                button.onclick=()=>pick(seat,section.number,button);
                row.append(button);
                if (selectedSeat?.number===seat.number) pick(seat,section.number,button);
            }
            if (section.seats.length===aisleAfter) row.append(el("small",unit+" "+section.number));
            map.append(row);
        }
        box.append(el("h3",className+" · "+variant),el("small",capacity+" places across "+sections.length+
            " "+unit+"s · Reference layout only"),summary,map,
            el("p",[...legend].map(([code,label])=>code+" = "+label).join(" · ")));
        return;
    }
    if (data.data.timeline && data.data.progress) {
        const d=data.data,p=d.progress;
        box.append(el("h3",[d.trainNo,d.trainName,d.trainNameHindi].filter(Boolean).join(" · ")),
            el("small",["NTES",d.date,p.journeyStatus,d.lastUpdate].filter(Boolean).join(" · ")));
        const banner=el("div","","ticket");
        banner.append(el("strong",d.statusNote || d.currentStationCode || "Awaiting position"),
            el("p",[p.percent!=null?p.percent+"% complete":null,
                p.distanceRemainingKm!=null?p.distanceRemainingKm+" km remaining":null,
                d.trainDelay!=null?"Delay "+d.trainDelay+" min":null].filter(Boolean).join(" · ")));
        box.append(banner,el("p",d.totalStoppageStations+" scheduled stops · "+p.passedStations+
            " stations passed · "+p.remainingStations+" remaining"));
        const route=d.timeline.map(s=>({...s,isHalt:s.type==="stoppage",position:s.status,
            platformNumber:s.platform,timing:s}));
        if (d.coachPosition?.length) {
            const coaches=el("details","","liveGroup");
            coaches.append(el("summary","Coach positions","liveGroupLabel"));
            for (const c of d.coachPosition) coaches.append(el("p",
                [c.position,c.number,c.coachClass!==c.number?c.coachClass:null,c.coachType,c.coachNo,c.operatedBy,c.manufacturedIn].filter(Boolean).join(" · ")));
            box.append(coaches);
        }
        renderLiveRoute(box,{route,currentStation:route[p.currentStationIndex-1]},el);
        return;
    }
    if (data.data.route && data.data.provider && data.data.status) {
        const d=data.data;
        box.append(el("h3",d.trainNo+" · "+d.trainName),
            el("small",[d.provider,d.journeyDate,d.status.replaceAll("_"," "),d.updatedAt].filter(Boolean).join(" · ")));
        const banner=el("div","","ticket");
        banner.append(el("strong",d.message || d.currentStation?.stationName || "Awaiting position"));
        if (d.nextStop) banner.append(el("p","Next halt · "+d.nextStop.stationCode+" "+d.nextStop.stationName+
            (d.nextStop.estimatedArrival?" · ETA "+d.nextStop.estimatedArrival:"")));
        box.append(banner,el("p",(d.totalStations-d.intermediateCount)+" scheduled stops · "+
            (d.intermediateCount ? d.intermediateCount+" pass-through stations" : "No pass-through details supplied")));
        renderLiveRoute(box,data.data,el);
        return;
    }
    if (data.scan && data.data.coverage==="partial") {
        const {journeyDate,count,trains,scheduleSource}=data.data;
        box.append(el("h3",count+" fog-related "+(count===1?"match":"matches")+" · "+journeyDate),
            el("p","Partial coverage · "+data.scan.checked+" trains checked. Only explicit fog reports and cancellations matching a winter schedule are included."));
        if (!data.scan.complete) box.append(el("strong","Incomplete scan · "+data.scan.checked+" of "+data.scan.totalCandidates+" checked"));
        if (!count) box.append(el("p","No matching disruptions in this scan. Other services may still be affected."));
        if (scheduleSource) {
            const link=el("a","Winter cancellation schedule · 2026–27");
            link.href=scheduleSource;
            link.target="_blank";
            link.rel="noopener noreferrer";
            box.append(link);
        }
        for (const train of trains) {
            const card=el("div","","ticket");
            card.append(el("h3",train.trainNo+" · "+train.trainName),
                el("p",[train.route.source?.name,train.route.destination?.name].map(name=>name || "—").join(" → ")));
            for (const event of train.disruptions) {
                card.append(el("strong",event.status.replaceAll("_"," ")+" · "+
                    (event.evidence==="NTES" ? "NTES fog report" : "Winter schedule match")));
                if (event.message) card.append(el("p",event.message));
            }
            card.append(el("small","Reported "+train.reportedAt));
            box.append(card);
        }
        return;
    }
    if (data.scan && data.summary) return disruptionPreview(box,data);
    if (data.data.stations && !data.data.trainNo) {
        const {query,count,stations} = data.data;
        box.append(el("h3",query + " · " + count + (count === 1 ? " match" : " matches")));
        if (!count) box.append(el("p",stationByName() ? "No stations found. Try a shorter name." : "No stations found. Try a shorter name or code."));
        for (const row of stations) {
            const {stationCode,stationName}=row;
            const card = el("div","","ticket");
            const link = el("a",stationCode + " · " + stationName);
            link.href = "/playground?endpoint=station-amenities&mode=request&provider=RailDrishti&stationCode=" + encodeURIComponent(stationCode);
            card.append(link);
            const area=[row.city,row.district,row.state].filter(Boolean);
            const region=[...new Set(area)].join(", ");
            if (region) card.append(el("p",region));
            const labels=[row.railwayName || row.railway,row.divisionName || row.division,row.category,row.stationType];
            if (labels.some(Boolean)) card.append(el("p",labels.filter(Boolean).join(" · ")));
            if (row.engineeringSection) card.append(el("p","Section · "+row.engineeringSection));
            const action=el("a","Station details");
            const exact="lat" in row;
            action.href="/playground?endpoint=station-by-code&mode=request&stationCode="+encodeURIComponent(stationCode);
            if (!exact) card.append(action);
            else if (row.lat!=null && row.lon!=null) {
                action.textContent="View map · "+row.lat+", "+row.lon;
                action.href="/playground?endpoint=station-location-on-map&mode=request&stationCode="+encodeURIComponent(stationCode);
                card.append(action);
            }
            box.append(card);
        }
        return;
    }
    if (data.data.summary && data.data.station) {
        box.append(el("h3",data.data.summary));
        for (const t of data.data.trains) {
            const card = el("div","","ticket");
            card.append(el("h3",t.trainNo+" · "+(t.trainName || "")+" "+(t.trainNameHindi || "")),
                el("p",[t.sourceName || t.source,t.destinationName || t.destination].filter(Boolean).join(" → ")),
                el("b","Arrival "+(t.arrival || "—")+" · Departure "+(t.departure || "—")+" · Platform "+(t.platformNumber || "—")),
                el("p",[t.trainType,t.classes,t.runningDays].filter(Boolean).join(" · ")));
            box.append(card);
        }
        return;
    }
    if (data.data.routes) {
        const {from,to,via,date,count,totalTrains,routes}=data.data;
        box.append(el("h3",[from,via,to].filter(Boolean).join(" → ")),
            el("p",[date || "All weekdays",count+(count===1?" route":" routes"),totalTrains+(totalTrains===1?" train":" trains")].join(" · ")));
        if (!count) box.append(el("p","No matching stops in saved schedules. Try a different date or remove the via station."));
        const range=(min,max)=>min===max ? String(min) : min+"–"+max;
        routes.forEach((route,i)=>{
            const card=el("details","","routeGroup");
            card.open=i===0;
            const title=el("summary","Route "+(i+1)+" · "+route.trainCount+(route.trainCount===1?" train":" trains"));
            title.append(el("small",[route.intermediateStops+(route.intermediateStops===1?" intermediate stop":" intermediate stops"),
                range(route.minDistanceKm,route.maxDistanceKm)+" km",range(route.minTravelMinutes,route.maxTravelMinutes)+" min"].join(" · ")));
            const stops=el("ol","");
            for (const stop of route.stations) {
                const item=el("li","");
                item.append(el("b",stop.stationCode),el("span",stop.stationName || "—"));
                if (stop.stationCode===via) item.append(el("em","Via"));
                stops.append(item);
            }
            const links=el("nav","");
            links.setAttribute("aria-label","Trains on route "+(i+1));
            for (const number of route.trainNumbers) {
                const link=el("a",number);
                link.href="/playground?endpoint=train-information&mode=combined&saved=1&trainNo="+encodeURIComponent(number);
                links.append(link);
            }
            card.append(title,stops,links);
            box.append(card);
        });
        return;
    }
    if (data.data.from && data.data.to && data.data.trains) {
        const {from,to,via,date,count,trains}=data.data;
        box.append(el("h3",[from,via,to].filter(Boolean).join(" → ")),
            el("p",(date || "All weekdays")+" · "+count+(count===1?" train":" trains")));
        if (!count) box.append(el("p","No matching saved routes. Try another day or omit the via station."));
        for (const t of trains) {
            const card=el("div","","ticket");
            const duration=Math.floor(t.travelMinutes/60)+"h "+t.travelMinutes%60+"m";
            card.append(el("h3",t.trainNo+" · "+t.trainName),
                el("b",t.departure+" → "+t.arrival+(t.arrivalDay>1?" (+"+(t.arrivalDay-1)+"d)":"")),
                el("p",[duration,t.distanceKm+" km",t.daysOfRun,t.trainType].filter(Boolean).join(" · ")));
            if (t.classes.length) card.append(el("small",t.classes.join(" · ")));
            box.append(card);
        }
        return;
    }
    if (data.data.journeyCount && data.data.stations) {
        const d=data.data;
        const metric = (title,{averageMinutes:minutes,observations})=>{
            const item=el("div","");
            const label=minutes==null ? "—" : minutes===0 ? "On time" :
                Math.abs(minutes)+" min "+(minutes<0 ? "early" : "late");
            item.append(el("small",title+" · "+observations+" reading"+(observations===1?"":"s")),
                el("strong",label,minutes>0?"late":minutes==null?"":"early"));
            return item;
        };
        const dates=d.firstDate===d.lastDate ? d.firstDate : d.firstDate+" – "+d.lastDate;
        box.append(el("h3",d.trainNo+" · "+(d.trainName || "Average delay")),
            el("small",dates+" · "+d.journeyCount+" saved journey"+(d.journeyCount===1?"":"s")));
        const summary=el("div","","stats delayStats");
        summary.append(metric("Arrival",d.arrival),metric("Departure",d.departure),metric("Destination",d.destination));
        box.append(summary);
        for (const stop of d.stations) {
            const row=el("div","","delayStop");
            row.append(el("b",[stop.stationCode,stop.stationName].filter(Boolean).join(" · ")),
                metric("Arrival",stop.arrival),metric("Departure",stop.departure));
            box.append(row);
        }
        return;
    }
    if (data.data.journeyDate && data.data.stations && data.data.trainNo) {
        const {trainNo,trainName,journeyDate,stations} = data.data;
        box.append(el("h3",trainNo+" · "+trainName),el("small",journeyDate+" · "+stations.length+" stops · IST"));
        for (const stop of stations) {
            const card = el("div","","ticket");
            card.append(el("h3",stop.stationCode+" · "+stop.stationName),el("small","Platform "+(stop.platformNumber ?? "—")));
            for (const event of ["Arrival","Departure"]) {
                const planned=stop["scheduled"+event], actual=stop["actual"+event], delay=stop[event.toLowerCase()+"Delay"];
                if (!planned && !actual) continue;
                const label=delay==null ? "" : delay===0 ? "On time" : Math.abs(delay)+" min "+(delay>0?"late":"early");
                const line=el("div",event+" · "+(planned ?? "—")+" → "+(actual ?? "—")+"  ");
                line.append(el("strong",label,delay>0?"late":"early"));
                card.append(line);
            }
            box.append(card);
        }
        return;
    }
    if (data.data.trains) {
        const {query,count,trains} = data.data;
        box.append(el("h3",query + " · " + count + (count === 1 ? " match" : " matches")));
        if (!count) box.append(el("p",byCategory() ? "No trains in this category in the current directory." : "No trains found. Try a shorter name."));
        for (const train of trains) {
            const card = el("div","","ticket");
            if (suggesting()) {
                const link = el("a",train.trainNo + " · " + train.trainName);
                link.href = "/playground?endpoint=train-information&mode=request&provider=NTES&trainNo=" + train.trainNo;
                card.append(link);
                box.append(card);
                continue;
            }
            card.append(el("h3",train.trainNo + " · " + (train.trainName || "Unknown")),
                el("div",train.trainType || "Type unavailable"));
            if (train.sourceDeparture) card.append(el("div","Departs " + train.sourceDeparture));
            if (train.travelMinutes != null) card.append(el("div","Journey · " + train.travelMinutes + " min"));
            if (train.scheduleFetchedAt) card.append(el("small","Schedule fetched " + new Date(train.scheduleFetchedAt).toLocaleString()));
            const days = el("div","Runs on","classList");
            for (const day of train.daysOfRun?.split(", ") ?? ["Unknown"]) days.append(el("span",day));
            box.append(card,days);
        }
        return;
    }
    const {trainInfo:t,route} = data.data;
    const ticket = el("div","","ticket");
    ticket.append(el("h3",t.train_no + " · " + t.train_name));
    if (t.train_name_hindi) ticket.append(el("div",t.train_name_hindi));
    const journey = el("div","","journey");
    for (const [name,code,time,day] of [
        [t.from_stn_name,t.from_stn_code,t.from_time,1],
        [t.to_stn_name,t.to_stn_code,t.to_time,t.destination_day]
    ]) {
        const end = el("div","");
        end.append(el("strong",time + "  " + code),el("div",name),el("small","Day " + day));
        journey.append(end);
    }
    ticket.append(journey);
    const stats = el("div","","stats");
    const days = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].filter((_,i)=>t.running_days?.[i]==="1");
    for (const [label,value] of [
        ["Distance",t.total_distance + " km"],["Duration",t.travel_time],
        ["Intermediate stops",Math.max(0,route.length-2)],["Train type",t.type],
        ["Runs on",days.length===7?"Daily":days.join(", ")],["Pantry",t.pantry_type]
    ]) {
        const stat = el("div","");
        stat.append(el("small",label),el("div",value === 0 ? "0" : value || "Unknown"));
        stats.append(stat);
    }
    box.append(ticket,stats);
    if (t.classes?.length) {
        const classes = el("div","Travel classes","classList");
        for (const code of t.classes) classes.append(el("span",code));
        box.append(classes);
    }
    box.append(el("h3","Route · " + route.length + " stations"));
    const table = el("table","");
    const row = (values, tag) => {
        const tr = el("tr","");
        values.forEach(v=>tr.append(el(tag,v)));
        table.append(tr);
    };
    row(["Station","Day","Arr.","Dep.","Halt","PF","Km"],"th");
    for (const s of route) row([s.stnName + " (" + s.stnCode + ")",s.day,s.arrival,s.departure,s.halt,s.platform ?? "—",s.distance],"td");
    box.append(table);
}
async function run(event) {
    event?.preventDefault();
    if (controller) return controller.abort();
    if (!canRun()) return;
    clearTimeout(suggestionTimer);
    suggestionRequest?.abort();
    const privateLookup=pnrSelected();
    if (privateLookup && !$("form").reportValidity()) return;
    controller = new AbortController();
    const path = endpoint();
    lastPath = path;
    data = null;
    render();
    $("metrics").textContent = "Sending…";
    $("run").textContent = "Cancel request";
    const inputs = $("form").querySelectorAll("select,input:enabled,#examples button");
    inputs.forEach(i => i.disabled = true);
    const start = performance.now();
    try {
        const options={signal:controller.signal,cache:"no-store"};
        if (privateLookup) {
            clearTimeout(privateTimer);
            options.method="POST";
            options.headers={"Content-Type":"application/json"};
            options.body=JSON.stringify({pnr:$("pnrNumber").value});
            $("pnrNumber").value="";
                    $("pnrFields").disabled=true;
        }
        const pendingResponse=fetch(path,options);
        delete options.body;
        const response = await pendingResponse;
        const text = await response.text();
        const ms = Math.round(performance.now()-start);
        if (privateLookup && (controller.signal.aborted || !pnrSelected())) return;
        data = JSON.parse(text);
        if (privateLookup) privateTimer=setTimeout(()=>{if (pnrSelected()) {clearPrivate();render();}},120000);
        if ((privateLookup || chartSelected() || select.value==="live-train-map" || reservationSelected()) && data.success)
            for (const b of $("views").children) b.classList.toggle("active",b.textContent==="Preview");
        if (byName() || stationByName() || byCategory()) showUsage(data.data?.count ?? 0);
        $("metrics").replaceChildren(el("b",response.status + " " + response.statusText,response.ok ? "" : "bad"),
            el("span",ms + " ms"),el("span",(new Blob([text]).size/1024).toFixed(1) + " KB"));
    } catch(error) {
        $("metrics").textContent = error.name === "AbortError" ? "Cancelled" : "Request failed";
    } finally {
        controller = null;
        inputs.forEach(i => i.disabled = false);
        $("pnrFields").disabled=!pnrSelected() || !canRun();
        $("run").replaceChildren("Run request",el("kbd","Ctrl ↵"));
        icon($("run"),"play");
        render();
    }
}
$("form").onsubmit = run;
document.addEventListener("keydown",event=>{
    if ($("codeMenu").hidden && event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        ($("comparison").hidden ? $("form") : $("compareForm")).requestSubmit();
    }
});
const samples = JSON.parse($("exampleData").textContent);
const exampleEndpoints = [...select.options];
let exampleSlug = exampleEndpoints.some(o=>o.value === saved.exampleSlug) ? saved.exampleSlug : select.value;
let explorerSlug = select.value;
let category = saved.category === "fallback" ? "seqential" : saved.category || "all";
const exampleList = $("exampleEndpoints");
function badge(enabled) {
    return el("span",enabled ? "Available" : "Unavailable","availability" + (enabled ? "" : " offline"));
}
function filterExamples() {
    const query = $("exampleSearch").value;
    let matches = 0;
    for (const button of exampleList.querySelectorAll("button")) {
        const option = exampleEndpoints.find(item=>item.value === button.dataset.endpoint);
        button.hidden = !matchesEndpoint(option.value,query,option.dataset.alias || option.dataset.parameters);
        if (!button.hidden) matches++;
    }
    $("noExamples").hidden = matches > 0;
}
for (const option of exampleEndpoints) {
    const button = el("button",option.textContent);
    button.dataset.endpoint = option.value;
    button.append(badge(available(option.value,"request")));
    button.onclick = ()=>{
        exampleSlug = option.value;
        category = "all";
        drawCode();
        window.scrollTo(0,0);
    };
    exampleList.append(button);
}
exampleList.append(el("p","No matching endpoints","noExamples"));
exampleList.lastChild.id = "noExamples";
$("exampleSearch").value = saved.exampleSearch || "";
$("exampleSearch").oninput = filterExamples;
filterExamples();

function codeBlock(title, text, label) {
    const box = el("div","","codeBlock");
    const bar = el("div","","tools");
    const button = el("button","Copy");
    button.setAttribute("aria-label","Copy " + title + " for " + label);
    icon(button,"copy");
    button.onclick = ()=>copy(text);
    bar.append(el("b",title),button);
    box.append(bar,el("pre",text));
    return box;
}
function exampleCard(item, language) {
    const card = el("article","","panel exampleCard");
    const heading = el("h3",item.title);
    const status = item.output.status || 200;
    icon(heading,status >= 400 ? "braces" : item.kind === "combined" ? "layers" : "signal");
    heading.append(el("span",String(status),status >= 400 ? "failure" : "success"));
    const path = el("code",item.path,"examplePath");
    path.prepend(el("b",item.private?"POST":"GET"));
    const url = location.origin + item.path;
    const snippet = item.private?samples.directPnr[language].replace("PROVIDER",item.provider).replace("http://127.0.0.1:3000",location.origin):{
        cURL:'curl -X GET "' + url + '"',
        JavaScript:'const response = await fetch("' + url + '");\nconst result = await response.json();\nconsole.log(result);',
        Python:'import requests\n\nresponse = requests.get("' + url + '", timeout=130)\nprint(response.json())'
    }[language];
    const body = el("div","","exampleBody");
    body.append(codeBlock(language,snippet,item.title),
        codeBlock(item.actual ? "Last response" : "Expected output",JSON.stringify(item.output,null,2),item.title));
    card.append(heading,path,body);
    return card;
}
function drawCode() {
    const slug = exampleSlug;
    const enabled = available(slug,"request");
    const combined = available(slug,"combined");
    const base = "/api/v1/" + slug;
    const live=slug==="live-train-status";
    const timetable = slug === "station-timetable";
    const number = slug==="coach-layout" ? "SL-72?seat=7" : live ? "12010" : slug==="station-routes" ? "HWH/BHP?via=BWN" : slug==="trains-between-stations" ? "HWH/GHY?via=NJP" : timetable ? "ST" : slug === "trains-by-category" ? "rajdhani?count=10" : slug === "trains-by-name" ? "bbs?count=10" : slug === "train-by-number" ? "22824" : "12345";
    const option = exampleEndpoints.find(o=>o.value === slug);
    $("codeTitle").replaceChildren(option.textContent,badge(enabled));
    for (const b of exampleList.querySelectorAll("button")) {
        b.setAttribute("aria-pressed",String(b.dataset.endpoint === slug));
    }
    const auto = slug.endsWith("-autocomplete") || slug === "stations-by-name";
    const exactStation = slug === "live-station" || slug === "station-location-on-map" || slug === "station-by-code" || slug === "station-timetable";
    const defaultOnly = slug==="reservation-chart" || slug==="seat-availability" || slug==="train-fare" || slug==="live-train-map" || dailyReport(slug) || (exactStation && !timetable) || slug === "station-amenities" || trainLookup(slug);
    if (defaultOnly && category === "seqential") category = "all";
    if (auto && ["live","seqential"].includes(category)) category = "all";
    if (!enabled || (!combined && category === "combined")) category = "all";
    for (const b of $("categories").children) {
        if (b.dataset.category === "seqential") b.textContent = slug==="pnr-status" || timetable || live ? "Sequential" : "Seqential";
        if (b.dataset.category === "live") b.textContent = slug==="coach-layout" ? "Examples" : defaultOnly && !["train-fare","seat-availability","pnr-status"].includes(slug) ? "Default" : "Live providers";
        b.hidden = (defaultOnly && b.dataset.category === "seqential") || (auto && ["seqential","live"].includes(b.dataset.category)) || (!enabled && b.dataset.category !== "all") || (b.dataset.category === "combined" && !combined);
        b.classList.toggle("active",b.dataset.category === category);
        b.setAttribute("aria-pressed",String(b.dataset.category === category));
    }
    for (const b of $("languages").children) b.setAttribute("aria-pressed",String(b.classList.contains("active")));
    const language = $("languages").querySelector(".active").textContent;
    const cards = [];
    if (enabled) {
        if (["seat-availability","train-fare"].includes(slug)) {
            for (const provider of ["ConfirmTKT","ixigo"]) {
                const data={...samples[slug].data,provider};
                if (slug==="train-fare") Object.assign(data,{date:null,fareType:"normal",totalFare:1275,breakdown:{}});
                else data.availability=data.availability.map(day=>({
                    ...day,rawStatus:day.availabilityText,
                    ...(day.predictionProvider ? {predictionProvider:provider,predictionFor:day.availabilityText,predictionExactMatch:true} : {})
                }));
                cards.push({kind:"live",title:provider+" · Illustrative "+(slug==="train-fare"?"normal fare":"calendar"),
                    path:base+"/request/"+provider+"/12345/HWH/GHY?class=3A&quota=GN",output:{success:true,data}});
            }
        }
        if (slug==="pnr-status") cards.push(
            {kind:"live",private:true,provider:"IndianRailways",title:"Indian Railways",path:base+"/request/IndianRailways",output:samples.indianRailwaysPnr},
            {kind:"live",private:true,provider:"PaytmTickets",title:"Paytm Tickets",path:base+"/request/PaytmTickets",output:samples.paytmPnr},
            {kind:"live",private:true,provider:"MMT",title:"MakeMyTrip",path:base+"/request/MMT",output:samples.mmtPnr},
            {kind:"live",private:true,provider:"RailMitra",title:"RailMitra",path:base+"/request/RailMitra",output:samples.railMitraPnr},
            {kind:"live",private:true,provider:"ConfirmTKT",title:"ConfirmTKT",path:base+"/request/ConfirmTKT",output:samples.confirmTktPnr},
            {kind:"live",private:true,provider:"eRail",title:"eRail",path:base+"/request/eRail",output:samples.eRailPnr},
            {kind:"live",private:true,provider:"redBus",title:"redBus",path:base+"/request/redBus",output:samples.redBusPnr},
            {kind:"combined",private:true,provider:"Consensus",title:"Consensus",path:base+"/request/Consensus",output:samples.consensusPnr},
            {kind:"seqential",private:true,provider:"Sequential",title:"Sequential · Example from ConfirmTKT",path:base+"/request/Sequential",output:samples.confirmTktPnr},
            {kind:"errors",private:true,provider:"IndianRailways",title:"Invalid PNR",path:base+"/request/IndianRailways",output:samples.pnrError});
        else if (slug==="reservation-chart") cards.push({kind:"live",title:"IRCTC · Chart excerpt",path:base+"/12345/HWH?class=3A&coach=B1",output:samples[slug]});
        else if (slug==="seat-availability") cards.push({kind:"live",title:"Indian Railways · Illustrative availability",path:base+"/12345/HWH/GHY?class=3A&quota=GN",output:samples[slug]});
        else if (slug==="train-fare") cards.push({kind:"live",title:"Indian Railways · Illustrative fare",path:base+"/12345/HWH/GHY?class=3A&quota=GN",output:samples[slug]});
        else if (slug==="live-train-map") cards.push({kind:"live",title:"Nationwide · RailJournal",path:base,output:samples[slug]});
        else if (slug==="coach-layout") {
            for (const [provider,output] of Object.entries(samples.coachProviders))
                cards.push({kind:"live",title:provider,path:base+"/request/"+provider+"/12010",output});
            cards.push({kind:"live",title:"Seat map",path:base+"/"+number,output:samples[slug]});
        } else if (slug==="live-station") cards.push({kind:"live",title:"NTES · 1 h 30 min",path:base+"/ST?hours=1&minutes=30&to=BRC",output:samples[slug]});
        else if (defaultOnly) cards.push({kind:"live",title:"Default",path:base+(dailyReport(slug) ? "" : trainLookup(slug) ? "/"+number : slug === "station-timetable" ? "/ST" : exactStation ? "/ASN" : "/request/RailDrishti/ASN"),output:samples[slug]});
        else if (auto) cards.push({kind:"directory",title:slug === "stations-by-name" ? "Stations by name" : slug === "station-autocomplete" ? "Station suggestions" : "Train suggestions",path:base+"/"+encodeURIComponent(samples[slug].data.query)+"?count=10",output:samples[slug]});
        else for (const provider of live ? liveProviders : timetable ? Array.from(board,r=>r.value) : providers) {
            const output=live && provider!=="NTES" ? structuredClone(samples.liveStandard) : samples[slug];
            if (live && provider!=="NTES") {
                const d=output.data;
                d.provider=provider;
                if (provider!=="NTES") d.message=d.updatedAt=null;
                if (["RailTribe","WhereIsMyTrain"].includes(provider)) {
                    d.route=d.route.filter(s=>s.isHalt);
                    d.currentStation=d.route.at(-1);
                    d.intermediateCount=0;
                    d.totalStations=d.route.length;
                }
                if (provider==="WhereIsMyTrain") d.journeyDate=null;
            }
            cards.push({kind:"live",title:provider,path:base+"/request/"+provider+"/"+number,output});
        }
        if (slug!=="pnr-status" && available(slug,"seqential")) cards.push({kind:"seqential",title:timetable||live?"Sequential":"Seqential",path:base+(timetable||live?"/request/Sequential/":"/request/Seqential/")+number,output:samples[slug]});
        if (slug==="train-information") cards.push({kind:"combined",title:"Saved Consensus",path:base+"/database/Consensus/"+number,output:samples[slug]});
        if (slug!=="pnr-status" && combined) cards.push({kind:"combined",title:"Consensus",path:base+"/request/Consensus/"+number,output:samples[slug]});
        if (slug!=="pnr-status" && slug === select.value && canRun() && queryInput().checkValidity()) {
            const path = endpoint();
            const current = cards.find(item=>item.path === path);
            if (data && lastPath === path) {
                if (current) Object.assign(current,{output:data,actual:true});
                else cards.unshift({kind:mode.value === "combined" ? "combined" : "live",title:"Current request",path,output:data,actual:true});
            }
        }
        const errors = slug==="pnr-status"?[]:slug==="reservation-chart"?[{title:"Invalid date",path:"12345/HWH?date=invalid",output:samples.chartError}]:["seat-availability","train-fare"].includes(slug)?[{title:"Missing class",path:"12345/HWH/GHY",output:{success:false,status:400,error:{code:"MISSING_PARAMETER",message:"A required parameter is missing."}}}]:slug==="live-train-map"?[{title:"Unexpected parameter",path:"?date=invalid",output:{success:false,status:400,error:{code:"BAD_REQUEST",message:"The request is malformed."}}}]:slug==="coach-layout"?samples.coachErrors:live ? samples.liveErrors : ["station-routes","trains-between-stations"].includes(slug) ? samples.betweenErrors : slug==="trains-by-category" ? samples.categoryErrors : dailyReport(slug) ? samples.cancellationErrors : exactStation ? samples.codeErrors : slug==="average-train-delay" ? samples.delayErrors : ["train-history","train-by-number"].includes(slug) ? samples.numberErrors : slug === "station-amenities" ? samples.stationErrors : auto ? samples.autocompleteErrors : slug === "trains-by-name" ? samples.nameErrors : samples.errors;
        for (const error of errors) cards.push({...error,kind:"errors",path:base+(dailyReport(slug)||slug==="live-train-map"?"":"/")+(auto ? encodeURIComponent(samples[slug].data.query)+"?count=0" : error.path).replace("/12345","/"+number)});
    } else {
        cards.push({title:"Endpoint unavailable",path:base+(option.dataset.example || ""),output:samples.unavailable});
    }
    const visible = cards.filter(item=>category === "all" || item.kind === category);
    $("exampleCards").replaceChildren(...visible.map(item=>exampleCard(item,language)));
}
function prepareCode() {
    if (explorerSlug !== select.value) {
        exampleSlug = explorerSlug = select.value;
        $("exampleSearch").value = "";
        filterExamples();
        category = "all";
    }
    drawCode();
    if (saved.exampleSidebar != null) exampleList.scrollTop = saved.exampleSidebar;
}
for (const button of $("categories").children) button.onclick = ()=>{
    category = button.dataset.category;
    drawCode();
};
tabs("languages",drawCode);
tabs("views",render);
$("copyUrl").onclick = ()=>copy(location.origin+endpoint());
$("copy").onclick = ()=>copy(JSON.stringify(data,null,2));
$("download").onclick = ()=>{
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    a.download = lastPath.slice(8).replaceAll("/","-") + ".json";
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
let records = [];
let currentNumber = saved.currentNumber;
let previousInput = saved.endpoint === "trains-by-name" ? saved.trainName : saved.number;
function drawComparison() {
    const rows = compareRows(records, $("section").selectedIndex === 1, byName() ? "name" : select.value === "train-by-number");
    const changed = rows.filter(r=>r.conflict || r.gap);
    const available = records.filter(r=>r.provider !== "Combined" && r.data).length;
    $("counts").textContent = available + " of " + providers.length + " providers · " +
        changed.length + " differing fields";
    const table = el("table","");
    const head = table.createTHead().insertRow();
    head.append(el("th","Field"));
    for (const record of records) {
        const th = el("th",record.provider);
        if (record.provider === "Combined") th.className = "combined";
        th.scope = "col";
        if (!record.data) th.append(el("small",record.status));
        head.append(th);
    }
    const body = table.createTBody();
    let group;
    for (const row of !available ? [] : $("diffOnly").checked ? changed : rows) {
        if (row.group && row.group !== group) {
            group = row.group;
            const cell = body.insertRow().insertCell();
            cell.colSpan = records.length+1;
            cell.className = "station";
            cell.textContent = group;
        }
        const tr = body.insertRow();
        const label = el("th",row.label);
        label.scope = "row";
        tr.append(label);
        row.values.forEach((value,i)=>{
            const td = tr.insertCell();
            const display = Array.isArray(value) ? value.join(", ") : value;
            td.textContent = display == null || display === "" ? "—" : display;
            const provider = records[i].provider;
            td.dataset.provider = provider;
            if (provider === "Combined") {
                td.className = "combined";
                if (typeof row.source === "string") td.append(el("small",row.source));
                else if (row.source) td.title = Object.entries(row.source).map(([c,p])=>c+" · "+p).join("\n");
            }
            else if (!records[i].data) td.className = "unavailable";
            else if (row.missing[i]) td.className = row.gap ? "missing" : "unavailable";
            else if (row.conflict) td.className = "different";
            if (provider !== "Combined" && row.source && typeof row.source === "object") {
                const codes = Object.keys(row.source).filter(code=>row.source[code] === provider);
                if (codes.length) {
                    td.className = "selected";
                    td.append(el("small","✓ " + codes.join(", ")));
                }
            } else if (row.source === provider) {
                td.className = "selected";
                td.append(el("span","✓","tick"));
                td.title = "Selected from " + provider;
            }
        });
    }
    const matrix = $("matrix");
    matrix.replaceChildren(table);
    matrix.scrollTop = matrix.scrollLeft = 0;
    if (!body.rows.length) matrix.append(el("p",available ? "No differences across available records." :
        "No stored schedules available for this train.", "summary"));
}
async function compare(event) {
    event?.preventDefault();
    const input = byName() ? $("compareName") : $("compareNumber");
    currentNumber = input.value;
    $("compareTitle").textContent = "Train " + currentNumber;
    $("counts").textContent = "Reading stored schedules…";
    $("matrix").replaceChildren();
    const controls = $("comparison").querySelectorAll("input,button,select");
    controls.forEach(c=>c.disabled=true);
    try {
        if (byName()) {
            const response = await fetch("/playground/comparison/trains-by-name/"+encodeURIComponent(input.value.trim()) + countQuery());
            if (!response.ok) throw Error();
            const {data} = await response.json();
            records = providers.map(provider=>{
                const trains = data.records[provider];
                return {provider,status:"No record",data:trains.length ? new Map(trains.map(train=>[train.trainNo,train])) : null};
            });
        } else {
            records = await loadSchedules(currentNumber,providers);
            if (select.value === "train-by-number") records = records.filter(r=>r.provider !== "Combined");
        }
    } catch {
        $("counts").textContent = "Could not compare trains. Check your search and try again.";
        return;
    } finally {
        controls.forEach(c=>c.disabled=false);
        $("compareNumber").disabled = byName();
        $("compareName").disabled = !byName();
    }
    drawComparison();
}
function showMode() {
    const examples = location.hash === "#code-examples";
    const comparing = !reservationSelected() && select.value!=="live-train-map" && !coach() && !liveSelected() && !historical() && !between() && !byCategory() && !reportSelected() && !station() && !stationByName() && !suggesting() && location.hash === "#comparison";
    $("codeMenu").hidden = !examples;
    $("explorer").hidden = comparing || examples;
    $("comparison").hidden = !comparing;
    document.querySelector(".modes").hidden = examples;
    document.querySelector(".hero h1").textContent = examples ? "Code examples" : "API Playground";
    document.querySelector(".hero p").textContent = examples
        ? "Browse endpoints, provider requests and error responses."
        : "Test train information requests and compare provider data.";
    const playground = document.querySelector('.navActions a[href="/playground"]');
    (examples ? playground : $("showCode")).removeAttribute("aria-current");
    (examples ? $("showCode") : playground).setAttribute("aria-current","page");
    $("exploreTab").setAttribute("aria-pressed",String(!comparing && !examples));
    $("compareTab").setAttribute("aria-pressed",String(comparing));
    if (examples) prepareCode();
    if (comparing && !($("compareNumber").disabled && $("compareName").disabled)) {
        $("section").hidden = select.value === "train-by-number" || byName();
        $("compareNumber").disabled = byName();
        $("compareName").disabled = !byName();
        $("compareNumber").parentElement.hidden = byName();
        $("compareName").parentElement.hidden = !byName();
        if ($("section").hidden) $("section").selectedIndex = 0;
        document.querySelector(".legend span:nth-child(3)").hidden = $("section").hidden;
        if (!currentNumber || previousInput !== queryInput().value) {
            currentNumber = queryInput().checkValidity() ? queryInput().value : byName() ? "bbs" : "12345";
        }
        previousInput = queryInput().value;
        (byName() ? $("compareName") : $("compareNumber")).value = currentNumber;
        compare();
    }
}
$("compareForm").onsubmit = compare;
$("compareNumber").oninput = e=>e.target.value = e.target.value.replace(/\D/g,"");
$("section").onchange = $("diffOnly").onchange = drawComparison;
$("compareTab").onclick = ()=>location.hash = "comparison";
$("exploreTab").onclick = ()=>location.hash = "";
document.querySelector('.navActions a[href="/playground"]').onclick = event=>{
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    location.hash = "";
};
window.addEventListener("hashchange",showMode);
railSession.capture(()=>pnrSelected() || lastPath?.startsWith("/api/v1/pnr-status")?null:({
    savedSchedule:$("savedSchedule").checked,
    chartFields:Object.fromEntries(Object.entries(chartInputs).map(([key,id])=>[key,$(id).value])),
    reservationProvider:reservationProvider.value,fareClass:$("fareClass").value,fareQuota:$("fareQuota").value,
    routeInputs:Object.fromEntries(routeInputs.map(id=>[id,$(id).value])),
    coachProvider:coachProvider.value,coachTrain:$("coachTrain").value,coachDate:$("coachDate").value,layout:$("layout").value,seat:$("seat").value,endpoint:select.value,mode:mode.value,source:source.value,liveSource:liveSource.value,liveDate:$("liveDate").value,number:$("number").value,trainName:$("trainName").value,trainCategory:$("trainCategory").value,query:$("suggestQuery").value,stationName:$("stationName").value,stationQuery:$("stationQuery").value,board:board.value,date:$("journeyDate").value,historyDate:$("historyDate").value,savedDate:$("savedDate").value,liveTo:$("liveTo").value,liveHours:$("liveHours").value,liveMinutes:$("liveMinutes").value,stationCode:$("stationCode").value,count:$("resultCount").value,
    data,lastPath,metrics:Array.from($("metrics").children,node=>node.textContent),
    views:$("views").querySelector(".active").textContent,
    languages:$("languages").querySelector(".active").textContent,category,exampleSlug,
    exampleSearch:$("exampleSearch").value,exampleSidebar:exampleList.scrollTop,
    section:$("section").selectedIndex,diff:$("diffOnly").checked,currentNumber,
    comparison:!$("comparison").hidden,outputScroll:output.scrollTop
}));
const initialDate = preset.get("date") || saved.savedDate;
function setSavedDates({dates,today}) {
    const field = $("savedDate");
    const preferred = field.value || initialDate;
    const selected = dates.includes(preferred) ? preferred : dates.includes(today) ? today : dates.at(-1);
    field.replaceChildren(...dates.map(date=>new Option(date.split("-").reverse().join("-"),date)));
    if (selected) field.value=selected;
    else field.add(new Option("No saved dates available",""));
    if (reportSelected()) refresh();
}
window.addEventListener("sync-status",event=>setSavedDates(event.detail));
if (window.railSyncStatus) setSavedDates(window.railSyncStatus);
refresh();
showMode();
render();
output.scrollTop = saved.outputScroll || 0;
if (saved.endpoint) railSession.scroll();
}
