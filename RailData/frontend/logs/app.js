"use strict";
const $ = id => document.getElementById(id);
const day = 86400000;
const istDay = time => Math.floor((time + 19800000) / day);
const date = new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",timeZone:"Asia/Kolkata"});
const stamp = new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",second:"2-digit",timeZone:"Asia/Kolkata"});
let logs = [], limit = 50;
function draw() {
    const days = Number($("range").value);
    const first = istDay(Date.now()) - days + 1;
    const counts = Array(days).fill(0);
    const recent = logs.filter(r=>istDay(r.time)>=first && istDay(r.time)<first+days);
    for(const r of recent) counts[istDay(r.time)-first]++;
    const max = Math.max(...counts);
    $("period").textContent = "Last "+days+" days · IST";
    $("total").textContent = recent.length.toLocaleString();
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
        const caption = document.createElement("span");
        caption.textContent = label;
        col.append(value,bar,caption);
        $("chart").append(col);
    });
    $("chart").scrollLeft = $("chart").scrollWidth;
    for(const b of $("ranges").children) b.setAttribute("aria-pressed",parseInt(b.textContent)===days);
    const rows=recent.filter(r=>!$("status").value || String(r.status)===$("status").value);
    $("count").textContent=rows.length;
    $("entries").replaceChildren();
    for(const r of rows.slice(0,limit)){
        const tr=$("entries").insertRow();
        for(const v of [stamp.format(r.time),r.path,r.status,r.duration.toFixed(2)+" ms"]) tr.insertCell().textContent=v;
        tr.cells[2].className=r.status<400?"ok":"bad";
    }
    $("more").hidden=rows.length<=limit;
    $("message").textContent=rows.length?"":"No requests match this period and status.";
}
function reset(){limit=50; draw();}
$("range").onchange=$("status").onchange=reset;
for(const b of $("ranges").children) b.onclick=()=>{$("range").value=parseInt(b.textContent);reset();};
$("more").onclick=()=>{limit+=50;draw();};
async function refresh(){
    $("reload").disabled=true;
    try {
        const res=await fetch("/logs/data",{cache:"no-store"});
        if(!res.ok) throw Error();
        logs=await res.json();
        const selected=$("status").value;
        const codes=[...new Set(logs.map(r=>String(r.status)))].sort();
        $("status").replaceChildren(new Option("All statuses",""),...codes.map(c=>new Option(c,c)));
        if(codes.includes(selected)) $("status").value=selected;
        reset();
    } catch { $("message").textContent="Could not load requests. Try refreshing."; }
    finally { $("reload").disabled=false; }
}
$("reload").onclick=refresh;
refresh();
