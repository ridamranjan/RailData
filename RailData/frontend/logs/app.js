"use strict";
const $ = id => document.getElementById(id);
const day = 86400000;
const istDay = time => Math.floor((time + RailTime.offsetMinutes * 60000) / day);
const date = new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",timeZone:"Asia/Kolkata"});
const stamp = new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",second:"2-digit",timeZone:"Asia/Kolkata"});
let logs = [], limit = 50;
const saved = railSession.saved;
if (saved.range) $("range").value = saved.range;
const expanded = new Set(saved.expanded);
railSession.capture(()=>({range:$("range").value,status:$("status").value,limit,
    expanded:[...expanded],chartScroll:$("chart").scrollLeft}));
const requestCount = row => row.requestCount ?? (row.providers?.length || 1);
function addRow(time, name, result) {
    const row = $("entries").insertRow();
    for (const value of [time,name,result.status,result.duration.toFixed(2)+" ms"]) {
        row.insertCell().textContent = value;
    }
    row.cells[2].className = result.status < 400 ? "ok" : "bad";
    return row;
}

function addBreakdown(parent, providers, key, path) {
    const toggle = document.createElement("button");
    const successes = providers.filter(p => p.status < 400).length;
    toggle.className = "providerToggle";
    toggle.textContent = `${path.includes("/Sequential/") ? "Sequential" : path.includes("/Seqential/") ? "Seqential" : "Consensus"} · ${successes}/${providers.length} succeeded`;
    toggle.setAttribute("aria-expanded",String(expanded.has(key)));
    parent.cells[1].append(toggle);
    const children = providers.map(item => {
        const row = addRow(item.source === "local" ? "Local" : item.source === "live" ? "Live" : "",item.trainNo ? item.trainNo + " · " + item.provider : item.provider,item);
        row.id = "provider-result-" + row.rowIndex;
        row.className = "providerResult";
        row.hidden = !expanded.has(key);
        return row;
    });
    toggle.setAttribute("aria-controls",children.map(row => row.id).join(" "));
    toggle.onclick = () => {
        const expand = toggle.getAttribute("aria-expanded") !== "true";
        if (expand) expanded.add(key);
        else expanded.delete(key);
        toggle.setAttribute("aria-expanded",String(expand));
        for (const row of children) row.hidden = !expand;
    };
}
function draw() {
    const days = Number($("range").value);
    const first = istDay(Date.now()) - days + 1;
    const counts = Array(days).fill(0);
    const status = $("status").value;
    const rows = [];
    let total = 0, filtered = 0, matchingRows = 0;
    for (const row of logs) {
        const index = istDay(row.time) - first;
        if (!(index >= 0 && index < days)) continue;
        const requests = requestCount(row);
        counts[index] += requests;
        total += requests;
        if (status && String(row.status) !== status) continue;
        filtered += requests;
        matchingRows++;
        if (rows.length < limit) rows.push(row);
    }
    const max = Math.max(...counts);
    $("period").textContent = "Last "+days+" days · IST";
    $("total").textContent = total.toLocaleString();
    $("peak").textContent = "Peak day · "+max;
    $("today").textContent = "Today · "+counts.at(-1);
    $("chart").replaceChildren();
    counts.forEach((count,i)=>{
        const col=document.createElement("div");
        const label = i===days-1 ? "Today" : date.format((first+i)*day);
        col.title = label+" · "+count+" requests";
        const ns = "http://www.w3.org/2000/svg";
        const bar = document.createElementNS(ns,"svg");
        bar.setAttribute("aria-hidden","true");
        const rect = document.createElementNS(ns,"rect");
        const height = count ? Math.max(2, 180 * count / max) : 0;
        rect.setAttribute("width","100%");
        rect.setAttribute("y",180-height);
        rect.setAttribute("height",height);
        rect.setAttribute("rx",Math.min(6,height/2));
        bar.append(rect);
        if(count===max && count) col.className="peak";
        const value=document.createElement("b");
        value.textContent=count;
        if(count>99) col.classList.add("largeCount");
        const caption = document.createElement("span");
        caption.textContent = label;
        col.append(value,bar,caption);
        $("chart").append(col);
    });
    $("chart").scrollLeft = $("chart").scrollWidth;
    for(const b of $("ranges").children) b.setAttribute("aria-pressed",parseInt(b.textContent)===days);
    $("count").textContent=filtered.toLocaleString();
    $("entries").replaceChildren();
    for(const r of rows){
        const tr = addRow(stamp.format(r.time),r.path,r);
        if (r.providers?.length) addBreakdown(tr,r.providers,[r.time,r.path,r.duration].join("|"),r.path);
    }
    $("more").hidden=matchingRows<=limit;
    $("message").textContent=matchingRows?"":"No requests match this period and status.";
}
function reset(){limit=50; draw();}
$("range").onchange=$("status").onchange=reset;
for(const b of $("ranges").children) b.onclick=()=>{$("range").value=parseInt(b.textContent);reset();};
$("more").onclick=()=>{limit+=50;draw();};
async function refresh(restore = false){
    $("reload").disabled=true;
    try {
        const res=await fetch("/logs/data",{cache:"no-store"});
        if(!res.ok) throw Error();
        logs=await res.json();
        const selected=restore ? saved.status : $("status").value;
        const codes=[...new Set(logs.map(r=>String(r.status)))].sort();
        $("status").replaceChildren(new Option("All statuses",""),...codes.map(c=>new Option(c,c)));
        if(codes.includes(selected)) $("status").value=selected;
        limit = restore && saved.limit || 50;
        draw();
        if (restore) {
            if (saved.chartScroll != null) $("chart").scrollLeft = saved.chartScroll;
            railSession.scroll();
        }
    } catch { $("message").textContent="Could not load requests. Try refreshing."; }
    finally { $("reload").disabled=false; }
}
$("reload").onclick=()=>refresh();
refresh(true);
