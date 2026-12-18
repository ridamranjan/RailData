/* exported renderNationwideMap */
"use strict";

let leafletReady;

function loadLeaflet() {
    if (leafletReady) return leafletReady;
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = "/playground/leaflet.css";
    const script = document.createElement("script");
    script.src = "/playground/leaflet.js";
    const loaded = asset => new Promise((resolve, reject) => {
        asset.onload = resolve;
        asset.onerror = reject;
    });
    leafletReady = Promise.all([loaded(style), loaded(script)]).catch(error => {
        style.remove();
        script.remove();
        leafletReady = null;
        throw error;
    });
    // Keep the Playground's overrides after Leaflet's defaults.
    document.head.insertBefore(style, document.querySelector('link[href="/playground/style.css"]'));
    document.head.append(script);
    return leafletReady;
}

function renderNationwideMap(box,d,el) {
    let disposed = false;
    let unmount;
    loadLeaflet().then(() => {
        if (!disposed) unmount = mountMap(box,d,el);
    }, () => {
        if (!disposed) box.append(el("p","Could not load the map. Try again."));
    });
    return () => {
        disposed = true;
        unmount?.();
    };
}

function mountMap(box,d,el) {
    const card=el("section","","trainMap");
    const canvas=el("div","","trainCanvas");
    const search=el("input","");
    search.type="search";
    search.placeholder="Train number, name or station";
    search.setAttribute("aria-label",search.placeholder);
    const actions=el("div","","mapActions");
    const reset=el("button","All India");
    reset.type="button";
    actions.append(search,reset);
    const status=el("p","");
    status.setAttribute("aria-live","polite");
    const source=el("a","RailJournal");
    source.href="https://railjournal.in/Railradar.php";
    source.target="_blank";
    source.rel="noopener noreferrer";
    const stamp=el("small",d.lastSweepAt.slice(0,19).replace("T"," ")+" IST · ");
    stamp.append(source);
    const list=el("div","","nationalList");
    card.append(el("h3","India · "+d.count.toLocaleString("en-IN")+" active journeys"),stamp,actions,canvas,status,list);
    box.append(card);
    const map=L.map(canvas,{preferCanvas:true,scrollWheelZoom:false});
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{
        maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    const markers=L.layerGroup().addTo(map);
    const title=t=>[t.trainNo,t.trainName,t.journeyDate].filter(Boolean).join(" · ");
    const station=s=>s?.name || s?.code || "Unknown";
    function details(t) {
        const item=el("div","");
        item.append(el("strong",title(t)),el("div",station(t.currentStation)+" → "+station(t.upcomingStation)),
            el("small",[t.trainType,t.lastChangedAt?.slice(11,16)].filter(Boolean).join(" · ")));
        return item;
    }
    function draw() {
        const q=search.value.trim().toUpperCase();
        const matches=d.trains.filter(t=>[t.trainNo,t.trainName,t.currentStation?.code,t.currentStation?.name,
            t.upcomingStation?.code,t.upcomingStation?.name].some(v=>v?.toUpperCase().includes(q)));
        const groups=new Map();
        markers.clearLayers();
        list.replaceChildren();
        let mapped=0;
        for (const t of matches) {
            const s=t.currentStation;
            if (s?.lat!=null) {
                if (!groups.has(s.code)) groups.set(s.code,[]);
                groups.get(s.code).push(t);
                mapped++;
            }
        }
        const bounds=L.latLngBounds([]);
        const locations=new Map();
        for (const [code,trains] of groups) {
            const s=trains[0].currentStation;
            const xy=[s.lat,s.lon];
            bounds.extend(xy);
            const marker=L.circleMarker(xy,{radius:trains.length>1?7:4,color:"white",weight:1,
                fillColor:trains.length>1?"#e04727":"#254ad4",fillOpacity:0.88}).addTo(markers);
            marker.bindTooltip(el("span",s.name+" · "+trains.length));
            marker.bindPopup(()=>{
                const body=el("div","","nationalList");
                for (const t of trains) body.append(details(t));
                return body;
            });
            locations.set(code,marker);
        }
        if (bounds.isValid()) map.fitBounds(bounds,{padding:[14,14],maxZoom:10,animate:false});
        else map.setView([22,79],4);
        status.textContent=mapped+" of "+matches.length+" journeys mapped · Orange marks multiple trains at a station.";
        let shown=0;
        const more=el("button","Show more journeys");
        more.type="button";
        function appendPage() {
            more.remove();
            for (const t of matches.slice(shown,shown+30)) {
            const row=el("button","");
            row.type="button";
            row.append(details(t));
            const marker=locations.get(t.currentStation?.code);
            row.disabled=!marker;
            if (marker) row.onclick=()=>{
                map.setView(marker.getLatLng(),11,{animate:false});
                marker.openPopup();
            };
            list.append(row);
        }
            shown+=30;
            if (shown<matches.length) list.append(more);
        }
        more.onclick=appendPage;
        list.scrollTop=0;
        appendPage();
    }
    reset.onclick=()=>{search.value="";draw();};
    search.oninput=draw;
    draw();
    const observer=new ResizeObserver(()=>map.invalidateSize());
    observer.observe(canvas);
    return ()=>{observer.disconnect();map.remove();};
}
