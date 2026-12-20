/* global module */
"use strict";

const RailPreviews = (() => {
    function renderLiveRoute(box,{route,currentStation},el) {
        const exact=route.indexOf(currentStation);
        const marked=route.findIndex(s=>s.position==="current" && (!currentStation || s.stationCode===currentStation.stationCode));
        const current=[exact,marked,route.findIndex(s=>currentStation && s.stationCode===currentStation.stationCode)]
            .find(index=>index>=0) ?? -1;
        const list=el("div","","liveRoute");
        const collapsible=[];
        let group;
        for (const [index,s] of route.entries()) {
            const active=index===current;
            const position=active?"current":(current>=0?index<current:s.position==="passed")?"passed":"upcoming";
            if (s.isHalt!==false) group=null;
            else if (!group) {
                let end=index+1;
                while (end<route.length && route[end].isHalt===false) end++;
                const count=end-index;
                const label=count+" intermediate station"+(count===1?"":"s");
                const containsCurrent=current>=index && current<end;
                // Keep the active segment open even when all other groups collapse.
                group=el(containsCurrent?"section":"details","","liveGroup");
                group.append(el(containsCurrent?"div":"summary",label,"liveGroupLabel"));
                if (!containsCurrent) collapsible.push(group);
                list.append(group);
            }
            const row=el("div","","liveStop "+position+(s.isHalt===false && !active?" passing":""));
            if (active) row.setAttribute("aria-current","location");
            row.append(el("b",[s.stationCode,s.stationName].filter(Boolean).join(" · ")),
                el("small",[active?"Last reported":null,s.isHalt===null?null:s.isHalt?"Halt":"Pass-through",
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

    function disruptionPreview(box,{scan,summary,data:groups},el) {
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

    return { berthState, renderOccupancy, renderLiveRoute, disruptionPreview };
})();

if (typeof module !== "undefined") module.exports = RailPreviews;
