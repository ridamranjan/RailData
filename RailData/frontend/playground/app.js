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

function compareRows(records, route) {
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

function available(endpoint, mode) {
    return endpoint === "train-information" && ["combined","request"].includes(mode);
}

function matchesEndpoint(id, query) {
    return query.trim().toLowerCase().split(/[\s-]+/).every(term => id.includes(term));
}

if (typeof module !== "undefined") module.exports = { loadSchedules, compareRows, available, matchesEndpoint };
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
const dialog = document.querySelector("dialog");
const output = $("output");
let data, controller, lastPath, timer;
const recent = [];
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
const canRun = () => available($("endpoint").value, mode.value);
const search = $("endpointSearch");
const list = $("endpointList");
const select = $("endpoint");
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
        if (!matchesEndpoint(option.value,query)) continue;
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
closePicker();
function endpoint() {
    return "/api/v1/" + $("endpoint").value + "/" + (mode.value === "combined" ? "" : mode.value + "/" + source.value + "/") + $("number").value;
}
function status(id, enabled) {
    $(id).textContent = enabled ? "Available" : "Not available";
    $(id).classList.toggle("offline", !enabled);
}
function refresh() {
    const enabled = canRun();
    const live = mode.value === "request";
    status("endpointStatus", Array.from(mode).some(r=>available($("endpoint").value,r.value)));
    status("typeStatus", enabled);
    $("run").disabled = !enabled;
    $("number").disabled = !enabled || !!controller;
    $("copyCode").disabled = !enabled;
    $("provider").hidden = !live || !enabled;
    $("combinedUsage").hidden = !enabled || mode.value !== "combined";
    for (const id of ["trainField","examples","pathBar"]) $(id).hidden = !enabled;
    if (!enabled) {
        $("notice").hidden = false;
        $("notice").textContent = "This endpoint is not implemented yet.";
        $("snippet").textContent = "No request available.";
        $("metrics").replaceChildren();
        data = null;
        render();
        return;
    }
    $("notice").hidden = !live;
    $("notice").textContent = "Contacts " + source.value + " and updates the stored record on success." +
        (source.value === "IndianRailways" ? " Complete the manual CAPTCHA on the server when prompted." : "");
    const path = endpoint();
    $("url").textContent = path;
    const url = location.origin + path;
    const language = $("languages").querySelector(".active").textContent;
    $("snippet").textContent = {
        cURL: 'curl -X GET "' + url + '"',
        JavaScript: 'const response = await fetch("' + url + '");\nconsole.log(await response.json());',
        Python: 'import requests\n\nresponse = requests.get("' + url + '", timeout=130)\nprint(response.json())'
    }[language];
    if (!controller && (!data || lastPath !== path)) {
        data = null;
        $("metrics").replaceChildren();
        render();
    }
}
$("form").oninput = () => {
    $("number").value = $("number").value.replace(/\D/g,"");
    refresh();
};
$("examples").onclick = e => {
    if (e.target.matches("button")) {
        $("number").value = e.target.textContent;
        refresh();
    }
};
function jsonView() {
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
function render() {
    output.closest(".response").classList.toggle("empty", !data);
    $("copy").disabled = $("download").disabled = !data;
    output.scrollTop = output.scrollLeft = 0;
    if (!data) {
        output.replaceChildren(el("div",!canRun() ? "Select an available endpoint to run a request." :
            controller ? "Fetching train information…" : "Run a request to see the response.","summary"));
        return;
    }
    if ($("views").querySelector(".active").textContent === "JSON") return jsonView();
    const box = el("div","","summary");
    output.replaceChildren(box);
    if (!data.success) {
        box.append(el("h3",data.error.code),el("p",data.error.message));
        return;
    }
    const {trainInfo:t,route} = data.data;
    box.append(el("h3",t.train_no + " · " + t.train_name),
        el("p", t.from_stn_code + " → " + t.to_stn_code + " · " + t.total_distance + " km · " + t.travel_time));
    const table = el("table","");
    const row = (values, tag) => {
        const tr = el("tr","");
        values.forEach(v=>tr.append(el(tag,v)));
        table.append(tr);
    };
    row(["Station","Day","Arr.","Dep.","Km"],"th");
    for (const s of route) row([s.stnName + " (" + s.stnCode + ")",s.day,s.arrival,s.departure,s.distance],"td");
    box.append(table);
}
async function run(event) {
    event?.preventDefault();
    if (controller) return controller.abort();
    if (!canRun()) return;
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
        const response = await fetch(path,{signal:controller.signal,cache:"no-store"});
        const text = await response.text();
        const ms = Math.round(performance.now()-start);
        data = JSON.parse(text);
        $("metrics").replaceChildren(el("b",response.status + " " + response.statusText,response.ok ? "" : "bad"),
            el("span",ms + " ms"),el("span",(new Blob([text]).size/1024).toFixed(1) + " KB"));
        recent.unshift({path,status:response.status,ms});
        recent.splice(20);
    } catch(error) {
        $("metrics").textContent = error.name === "AbortError" ? "Cancelled" : "Request failed";
    } finally {
        controller = null;
        inputs.forEach(i => i.disabled = false);
        $("run").replaceChildren("Run request",el("kbd","Ctrl ↵"));
        icon($("run"),"play");
        render();
    }
}
$("form").onsubmit = run;
document.addEventListener("keydown",event=>{
    if (!dialog.open && event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        ($("comparison").hidden ? $("form") : $("compareForm")).requestSubmit();
    }
});
tabs("languages",refresh);
tabs("views",render);
$("copyUrl").onclick = ()=>copy(location.origin+endpoint());
$("copyCode").onclick = ()=>copy($("snippet").textContent);
$("copy").onclick = ()=>copy(JSON.stringify(data,null,2));
$("download").onclick = ()=>{
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    a.download = lastPath.slice(8).replaceAll("/","-") + ".json";
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
function openDialog(title) {
    $("title").textContent = title;
    $("content").replaceChildren();
    dialog.showModal();
    return $("content");
}
$("close").onclick = ()=>dialog.close();
$("docs").onclick = ()=>{
    const box = openDialog("Train information API");
    box.append(el("p","Use GET with a five-digit train number. Keep leading zeros."));
    for (const [path,desc] of [
        ["12345","Combine saved schedules. The comparison shows sources and conflicting values."],
        ["database/NTES/12345","Read one stored schedule. A missing record returns 404."],
        ["request/NTES/12345","Fetch a fresh schedule from one provider and save it to SQLite."]
    ]) box.append(el("code","/api/v1/train-information/"+path),el("p",desc));
    box.append(el("p","Providers: " + providers.join(", ")));
};
$("history").onclick = ()=>{
    const box = openDialog("Request history");
    box.append(el("p",recent.length ? "Select a request to restore its parameters." : "No requests yet."));
    for (const item of recent) {
        const button = el("button",item.status+" · "+item.path+" · "+item.ms+" ms");
        button.disabled = Boolean(controller);
        button.onclick = ()=>{
            const parts = item.path.split("/");
            $("endpoint").value = parts[3];
            closePicker();
            mode.value = parts.length === 5 ? "combined" : parts[4];
            if (parts.length > 5) source.value = parts[5];
            $("number").value = parts.at(-1);
            refresh();
            showMode(false);
            dialog.close();
        };
        box.append(button);
    }
};
let records = [];
let currentNumber;
function drawComparison() {
    const rows = compareRows(records, $("section").selectedIndex === 1);
    const changed = rows.filter(r=>r.conflict || r.gap);
    const available = records.slice(0,-1).filter(r=>r.data).length;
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
    const input = $("compareNumber");
    currentNumber = input.value;
    $("compareTitle").textContent = "Train " + currentNumber;
    $("counts").textContent = "Reading stored schedules…";
    $("matrix").replaceChildren();
    const controls = $("comparison").querySelectorAll("input,button,select");
    controls.forEach(c=>c.disabled=true);
    records = await loadSchedules(currentNumber,providers);
    controls.forEach(c=>c.disabled=false);
    drawComparison();
}
function showMode(comparing) {
    $("explorer").hidden = comparing;
    $("comparison").hidden = !comparing;
    $("exploreTab").setAttribute("aria-pressed",String(!comparing));
    $("compareTab").setAttribute("aria-pressed",String(comparing));
    if (comparing && !$("compareNumber").disabled) {
        $("compareNumber").value = $("number").checkValidity() ? $("number").value : currentNumber || "12345";
        compare();
    }
}
$("compareForm").onsubmit = compare;
$("compareNumber").oninput = e=>e.target.value = e.target.value.replace(/\D/g,"");
$("section").onchange = $("diffOnly").onchange = drawComparison;
$("compareTab").onclick = ()=>showMode(true);
$("exploreTab").onclick = ()=>showMode(false);
refresh();
run();
}
