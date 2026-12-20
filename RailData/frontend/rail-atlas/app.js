/* global L */
"use strict";
(() => {
    const refreshInterval = 60_000;
    const $ = id => document.getElementById(id);
    const list = $("railList"),
        query = $("atlasQuery"),
        back = $("backAtlas"),
        sweep = $("sweep");
    const india = [
        [6.5, 67],
        [37.5, 98],
    ];
    const map = L.map("indiaMap", {
        preferCanvas: true,
        zoomSnap: 0.25,
        minZoom: 2,
        maxBounds: [
            [2, 61],
            [41, 103],
        ],
        maxZoom: 18,
        dragging: true,
        touchZoom: true,
        scrollWheelZoom: true,
        doubleClickZoom: true,
        zoomControl: false,
    });
    const layers = L.layerGroup().addTo(map);
    const routeLayers = L.layerGroup().addTo(map);
    map.createPane("indiaBase").style.zIndex = 240;
    map.attributionControl.addAttribution(
        'Boundaries: <a href="https://github.com/datameet/maps">DataMeet</a> and Election Commission of India via ' +
            '<a href="https://www.geoboundaries.org/countryDownloads">geoBoundaries</a> ' +
            '(<a href="https://creativecommons.org/licenses/by/2.5/in/">CC BY 2.5 IN</a>) · ' +
            'Track data: <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',
    );
    fetch("/rail-atlas/india-regions.geojson?v=datameet")
        .then(response => {
            if (!response.ok) throw new Error("India boundaries unavailable");
            return response.json();
        })
        .then(regions => {
            L.geoJSON(regions, {
                pane: "indiaBase",
                renderer: L.svg({ pane: "indiaBase" }),
                style: { className: "indiaRegion", weight: 1, fillOpacity: 1 },
                onEachFeature(feature, layer) {
                    const label = document.createElement("span");
                    label.textContent = feature.properties.name;
                    layer.bindTooltip(label, { sticky: true });
                },
            }).addTo(map);
        })
        .catch(() => {
            $("mapWarning").hidden = false;
        });

    const node = (tag, text, cls) => {
        const el = document.createElement(tag);
        if (text != null) el.textContent = text;
        if (cls) el.className = cls;
        return el;
    };
    map.createPane("indiaTracks").style.zIndex = 260;
    map.createPane("indiaStations").style.zIndex = 450;
    const railLines = L.layerGroup().addTo(map);
    const stationLabels = L.layerGroup().addTo(map);
    const majorStations = new Set(
        "NDLS ASR JAT LKO JP ADI MMCT PUNE MAO SBC MAS TVC SC BZA BBS HWH GHY PNBE BPL NGP JU RNC".split(" "),
    );
    let stationDirectory = [];
    function drawStationLabels() {
        stationLabels.clearLayers();
        if (!map.hasLayer(stationLabels) || !map.getBounds().isValid()) return;
        const bounds = map.getBounds();
        const zoom = map.getZoom();
        const occupied = new Set();
        for (const [code, name, lat, lon] of stationDirectory) {
            if ((!majorStations.has(code) && zoom < 8) || !bounds.contains([lat, lon])) continue;
            const screen = map.latLngToContainerPoint([lat, lon]);
            const cell = Math.floor(screen.x / 124) + ":" + Math.floor(screen.y / 28);
            if (occupied.has(cell)) continue;
            occupied.add(cell);
            const label = node("span", name);
            stationLabels.addLayer(
                L.marker([lat, lon], {
                    pane: "indiaStations",
                    interactive: false,
                    keyboard: false,
                    icon: L.divIcon({
                        className: "atlasStationLabel",
                        html: label,
                        iconSize: [0, 0],
                        iconAnchor: [0, 0],
                    }),
                }),
            );
        }
    }
    function showOverlayError() {
        $("railOverlayWarning").hidden = false;
    }
    fetch("/rail-atlas/tracks.json.gz")
        .then(response => {
            if (!response.ok) throw new Error("Track data unavailable");
            return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json();
        })
        .then(({ scale, lines }) => {
            const paths = lines.map(line => {
                const points = [];
                for (let i = 0; i < line.length; i += 2) points.push([line[i] / scale, line[i + 1] / scale]);
                return points;
            });
            railLines.addLayer(
                L.polyline(paths, {
                    pane: "indiaTracks",
                    renderer: L.canvas({ pane: "indiaTracks" }),
                    interactive: false,
                    color: "#55758b",
                    opacity: 0.56,
                    weight: 1,
                    smoothFactor: 2,
                }),
            );
        })
        .catch(showOverlayError);
    fetch("/rail-atlas/stations.json")
        .then(response => {
            if (!response.ok) throw new Error("Station names unavailable");
            return response.json();
        })
        .then(rows => {
            stationDirectory = rows.sort(
                (a, b) => Number(majorStations.has(b[0])) - Number(majorStations.has(a[0])),
            );
            drawStationLabels();
        })
        .catch(showOverlayError);
    stationLabels.on("add", drawStationLabels);
    map.on("moveend", drawStationLabels);
    const key = t => t.trainNo + "/" + t.journeyDate;
    const station = s => s?.name || s?.code || "Unknown";
    const point = s => (Number.isFinite(s?.lat) && Number.isFinite(s?.lon) ? [s.lat, s.lon] : null);
    const position = stop => point({ lat: stop.coordinates?.latitude, lon: stop.coordinates?.longitude });
    const stamp = value => (value ? value.slice(0, 16).replace("T", " ") + " IST" : "No report time");
    const count = n => n.toLocaleString("en-IN");
    let trains = [],
        selected = null,
        group = null,
        schedule = null,
        routeRequest,
        routeError = false,
        stampTime = null;
    let timer,
        loading = false,
        lastRead = 0,
        stream,
        revision,
        queuedRevision,
        shown = 40;
    const workspace = $("atlasWorkspace");
    const full = $("fullMap");
    const panelToggle = $("toggleJourneys");
    const expanded = () => workspace.classList.contains("expanded");
    const categories = [
        ["Vande Bharat", /^(VANDE BHARAT|VBEX|VNDM)/, "#d77610"],
        ["Rajdhani, Duronto and Shatabdi", /^(RAJDHANI|RAJ$|DURONTO|SHATABDI|SHT$)/, "#d54c78"],
        ["Tejas", /^TEJAS/, "#c84d40"],
        ["Amrit Bharat", /^AMRIT BHARAT/, "#b25727"],
        ["Jan Shatabdi", /^(JAN ?SHATABDI|JSH$)/, "#905eb6"],
        ["Garib Rath", /^(GARIB RATH|GR$)/, "#54872c"],
        ["Special", /^(TRAIN ON DEMAND|SPECIAL|SPL$|PREMIUM SPECIAL)/, "#a2612b"],
        ["Superfast", /^(SUPER ?FAST|SUF$)/, "#345ac8"],
        ["Mail and Express", /^(MAIL (?:AND )?EXPRESS|MEX$)/, "#337f94"],
        [
            "Passenger and commuter",
            /^(PASSENGER|PAS$|SUB(?:URBAN|A)?$|MEMU|DEMU|EMU|DMU|MMTS|MXMU|MXDU|MAIN LINE ELECTRICAL|DIESEL MULT)/,
            "#54865f",
        ],
        ["Other or unknown", /.*/, "#737d8d"],
    ];
    // Filters and marker redraws reuse the categories counted for this snapshot.
    const categoryByType = new Map();
    const categoryFor = train => {
        const raw = train.trainType || "";
        if (categoryByType.has(raw)) return categoryByType.get(raw);
        const type = raw
            .toUpperCase()
            .replace(/[_-]+|\s*&\s*/g, " ")
            .replace(/\s+/g, " ")
            .trim();
        const category = categories.find(([, pattern]) => pattern.test(type));
        categoryByType.set(raw, category);
        return category;
    };
    const categoryControls = new Map();
    for (const category of categories) {
        const [name, , color] = category;
        const label = node("label");
        const input = node("input");
        input.type = "checkbox";
        input.checked = true;
        input.onchange = () => reset(false);
        const swatch = node("span", null, "categorySwatch");
        swatch.style.backgroundColor = color;
        const total = node("small", "0");
        label.append(input, swatch, node("span", name), total);
        $("atlasCategories").append(label);
        categoryControls.set(category, { input, total });
    }
    function setCategories(checked) {
        for (const { input } of categoryControls.values()) input.checked = checked;
    }
    for (const [id, checked] of [
        ["allCategories", true],
        ["noCategories", false],
    ]) {
        $(id).onclick = () => {
            setCategories(checked);
            reset(false);
        };
    }
    const panel = $("journeyPanel");
    function showPanel(visible) {
        panel.hidden = !visible;
        panelToggle.setAttribute("aria-expanded", String(visible));
    }
    function setExpanded(on) {
        workspace.classList.toggle("expanded", on);
        full.title = on ? "Exit fullscreen" : "Enter fullscreen";
        full.setAttribute("aria-label", full.title);
        full.setAttribute("aria-pressed", String(on));
        full.focus({ preventScroll: true });
    }
    full.onclick = async () => {
        if (expanded()) {
            if (document.fullscreenElement === workspace) await document.exitFullscreen();
            else setExpanded(false);
            return;
        }
        // Fixed viewport mode also works in browsers without element fullscreen.
        try {
            await workspace.requestFullscreen?.();
        } catch {
            setExpanded(true);
            return;
        }
        if (!expanded()) setExpanded(true);
    };
    document.addEventListener("fullscreenchange", () => {
        const on = document.fullscreenElement === workspace;
        if (on !== expanded()) setExpanded(on);
    });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && expanded() && !document.fullscreenElement) setExpanded(false);
    });
    panelToggle.onclick = () => showPanel(panel.hidden);
    $("closeJourneys").onclick = () => {
        showPanel(false);
        panelToggle.focus();
    };
    query.onfocus = () => showPanel(true);
    const options = [$("atlasLayers"), $("atlasFilters")];
    function toggleOptions(active) {
        for (const button of options) {
            const open = button === active;
            button.setAttribute("aria-expanded", String(open));
            $(button.getAttribute("aria-controls")).hidden = !open;
        }
    }
    for (const button of options) {
        button.onclick = () => toggleOptions(button.getAttribute("aria-expanded") === "true" ? null : button);
    }
    document.addEventListener("click", event => {
        if (!event.target.closest(".atlasControls")) toggleOptions(null);
    });
    workspace.addEventListener("keydown", event => {
        const open = options.find(button => button.getAttribute("aria-expanded") === "true");
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        toggleOptions(null);
        open.focus();
    });
    for (const [id, layer] of [
        ["railLinesLayer", railLines],
        ["stationLabelsLayer", stationLabels],
        ["liveLayer", layers],
        ["routeLayer", routeLayers],
    ]) {
        $(id).onchange = () => {
            if ($(id).checked) map.addLayer(layer);
            else map.removeLayer(layer);
        };
    }
    $("mappedOnly").onchange = () => reset(false);
    $("zoomIn").onclick = () => map.zoomIn();
    $("zoomOut").onclick = () => map.zoomOut();
    map.on("zoomend zoomlevelschange", () => {
        $("zoomIn").disabled = map.getZoom() >= map.getMaxZoom();
        $("zoomOut").disabled = map.getZoom() <= map.getMinZoom();
    });
    function heading(from, to) {
        if (!from || !to) return null;
        const delta = map.project(to, 0).subtract(map.project(from, 0));
        return delta.x || delta.y ? Math.atan2(delta.x, -delta.y) : null;
    }
    function orient(pin, angle) {
        const shape = pin.getElement()?.firstElementChild;
        if (!shape) return;
        shape.classList.toggle("headed", angle !== null);
        shape.style.rotate = angle === null ? "" : angle + "rad";
    }
    function trainMarker(t, here, label, focused = false) {
        const size = focused ? 28 : 12;
        const shape = node("span", null, "atlasTrainShape");
        shape.style.setProperty("--train-color", categoryFor(t)[2]);
        shape.setAttribute("aria-hidden", "true");
        const pin = L.marker(here, {
            icon: L.divIcon({
                className: focused ? "atlasTrain atlasTrainSelected" : "atlasTrain",
                iconSize: [size, size],
                iconAnchor: [size / 2, size / 2],
                html: shape,
            }),
            title: label,
            alt: label,
            keyboard: focused,
            zIndexOffset: focused ? 1000 : 0,
        }).bindTooltip(node("span", label));
        pin.on("add", () => orient(pin, heading(here, point(t.upcomingStation))));
        return pin.addTo(layers);
    }
    let animation, trackWorker, trackTimeout;
    let motionRevision = 0;

    // Match and replay completed movement only. The latest report stays the endpoint.
    function animateReports(previous, markers, stops = []) {
        if (!previous || !map.hasLayer(layers) || matchMedia("(prefers-reduced-motion: reduce)").matches)
            return;
        const moves = [];
        for (const [t, pin] of markers) {
            const old = previous.get(key(t));
            const from = point(old?.currentStation);
            const to = point(t.currentStation);
            if (!from || !to || old.currentStation.code === t.currentStation.code) continue;
            if (L.latLng(from).distanceTo(to) < 20) continue;
            const start = stops.findIndex(stop => stop.stnCode === old.currentStation.code);
            const end = stops.findIndex(stop => stop.stnCode === t.currentStation.code);
            const via =
                start >= 0 && end > start
                    ? stops
                          .slice(start + 1, end)
                          .map(position)
                          .filter(Boolean)
                    : [];
            if (!via.length && old.upcomingStation?.code !== t.currentStation.code) {
                const next = point(old.upcomingStation);
                if (next) via.push(next);
            }
            moves.push({ pin, from, to, via, next: point(t.upcomingStation) });
        }
        if (!moves.length) return;
        try {
            trackWorker ??= new Worker("/rail-atlas/tracks-worker.js");
        } catch {
            return;
        }
        const revision = motionRevision;
        for (const move of moves) {
            move.pin.setLatLng(move.from);
            orient(move.pin, heading(move.from, move.via[0] || move.to));
        }
        let settled = false;
        function start(paths) {
            if (settled || revision !== motionRevision) return;
            settled = true;
            clearTimeout(trackTimeout);
            const moving = [];
            for (const [index, move] of moves.entries()) {
                const points = paths[index];
                if (!points || !map.hasLayer(layers)) {
                    move.pin.setLatLng(move.to);
                    orient(move.pin, heading(move.to, move.next));
                    continue;
                }
                const path = points.map(xy => L.latLng(xy));
                const distances = [0];
                for (let i = 1; i < path.length; i++) {
                    distances.push(distances[i - 1] + path[i - 1].distanceTo(path[i]));
                }
                move.pin.setLatLng(path[0]);
                moving.push({ ...move, path, distances, index: 1, angle: heading(path[0], path[1]) });
            }
            if (!moving.length) return;
            const hint = $("mapHint");
            const label = hint.textContent;
            hint.textContent = "Estimated track movement between station reports";
            const mapSection = workspace.querySelector(".atlasMap");
            mapSection.classList.add("travelling");
            const begin = performance.now();
            let last = begin;

            function step(now) {
                const fraction = Math.min(1, Math.max(0, (now - begin) / 3800));
                const turn = 1 - Math.exp(-(now - last) / 85);
                last = now;
                for (const move of moving) {
                    const { pin, path, distances, to, next } = move;
                    if (fraction === 1) {
                        pin.setLatLng(to);
                        orient(pin, heading(to, next));
                        continue;
                    }
                    const d = fraction * distances.at(-1);
                    while (move.index < path.length - 1 && distances[move.index] <= d) move.index++;
                    const i = move.index;
                    const part = (d - distances[i - 1]) / (distances[i] - distances[i - 1] || 1);
                    const a = path[i - 1],
                        b = path[i];
                    const target = heading(a, b);
                    if (target !== null) {
                        const delta = target - (move.angle ?? target);
                        move.angle =
                            (move.angle ?? target) + Math.atan2(Math.sin(delta), Math.cos(delta)) * turn;
                        orient(pin, move.angle);
                    }
                    pin.setLatLng([a.lat + (b.lat - a.lat) * part, a.lng + (b.lng - a.lng) * part]);
                }
                if (fraction < 1) animation = requestAnimationFrame(step);
                else {
                    mapSection.classList.remove("travelling");
                    hint.textContent = label;
                }
            }
            animation = requestAnimationFrame(step);
        }
        trackWorker.onmessage = event => {
            if (event.data.revision === revision) start(event.data.paths);
        };
        trackWorker.onerror = () => {
            trackWorker.terminate();
            trackWorker = undefined;
            start([]);
        };
        trackTimeout = setTimeout(() => start([]), 5000);
        trackWorker.postMessage({ revision, plans: moves.map(({ from, via, to }) => [from, ...via, to]) });
    }
    function fit(points) {
        if (points.length === 1) map.setView(points[0], 10, { animate: false });
        else
            map.fitBounds(points.length ? points : india, {
                paddingTopLeft: [22, points.length ? 54 : 16],
                paddingBottomRight: [22, points.length ? 32 : 16],
                maxZoom: 11,
                animate: false,
            });
    }
    function current() {
        return selected && trains.find(t => key(t) === selected);
    }
    // Keep the fields separate so a query cannot match across a field boundary.
    const searchFields = new WeakMap();
    function matchesText(train, text) {
        let fields = searchFields.get(train);
        if (!fields) {
            fields = [
                train.trainNo,
                train.trainName,
                train.journeyDate,
                train.currentStation?.name,
                train.currentStation?.code,
                train.upcomingStation?.name,
                train.upcomingStation?.code,
            ].map(value => value?.toLowerCase());
            searchFields.set(train, fields);
        }
        return fields.some(value => value?.includes(text));
    }
    function matches() {
        const text = query.value.trim().toLowerCase();
        const mappedOnly = $("mappedOnly").checked;
        return trains.filter(
            t =>
                categoryControls.get(categoryFor(t)).input.checked &&
                (!mappedOnly || point(t.currentStation)) &&
                (!group || t.currentStation?.code === group) &&
                (!text || matchesText(t, text)),
        );
    }
    function row(t) {
        const item = node("button");
        const head = node("span", null, "trainTop");
        head.append(node("b", t.trainNo), node("small", t.journeyDate));
        item.append(
            head,
            node("span", t.trainName || t.trainType || "Train", "trainName"),
            node("small", station(t.currentStation) + " → " + station(t.upcomingStation)),
        );
        item.onclick = () => select(t);
        return item;
    }
    function showResults(results) {
        $("railTitle").textContent = group
            ? group + " · " + count(results.length)
            : count(results.length) + " journeys";
        back.hidden = !group;
        list.replaceChildren();
        if (!results.length)
            list.append(
                node(
                    "p",
                    trains.length
                        ? "No matching journeys. Try another train or station."
                        : "No journeys to display.",
                ),
            );
        const more = node("button", "Show more journeys ↓");
        function append(start) {
            more.remove();
            for (const t of results.slice(start, shown)) list.append(row(t));
            if (shown < results.length) list.append(more);
        }
        more.onclick = () => {
            const start = shown;
            shown += 40;
            append(start);
            list.children[start]?.focus({ preventScroll: true });
        };
        append(0);
    }
    function colors() {
        const root = document.documentElement;
        const style = getComputedStyle(root);
        const token = name => style.getPropertyValue("--" + name).trim();
        return {
            line: token(root.dataset.tone === "dark" ? "glow" : "accent"),
            edge: token("surface"),
            ink: token("ink"),
        };
    }
    function marker(xy, title, color, radius, edge, layer = layers) {
        return L.circleMarker(xy, { radius, color: edge, weight: 1.5, fillColor: color, fillOpacity: 0.95 })
            .bindTooltip(node("span", title))
            .addTo(layer);
    }
    function drawNetwork(results, refit, previous) {
        const moving = [];
        const groups = new Map(),
            { edge, ink } = colors();
        let mapped = 0;
        for (const t of results) {
            const s = t.currentStation;
            if (!point(s)) continue;
            mapped++;
            if (!groups.has(s.code)) groups.set(s.code, []);
            groups.get(s.code).push(t);
        }
        const points = [];
        for (const entries of groups.values()) {
            const t = entries[0],
                xy = point(t.currentStation),
                many = entries.length > 1;
            points.push(xy);
            const label =
                station(t.currentStation) +
                " · " +
                (many ? entries.length + " trains" : t.trainNo + " " + (t.trainName || ""));
            if (many) {
                marker(xy, label, ink, 7, edge).on("click", () => {
                    group = t.currentStation.code;
                    shown = 40;
                    render(true);
                    showPanel(true);
                });
            } else {
                const pin = trainMarker(t, xy, label).on("click", () => select(t));
                moving.push([t, pin]);
            }
        }
        $("mapCount").textContent = count(mapped) + " of " + count(results.length) + " mapped";
        $("mapHint").textContent = "Arrows point toward the next station · Large dots group trains";
        animateReports(previous, moving);
        if (refit) fit(group || query.value.trim() ? points : []);
    }
    function drawJourney(t, refit, previous) {
        const { line, edge, ink } = colors();
        const stops = schedule?.route || [];
        const points = stops.map(position).filter(Boolean);
        const here = point(t.currentStation),
            next = point(t.upcomingStation);
        if (points.length >= 2) {
            L.polyline(points, { color: edge, weight: 8, interactive: false }).addTo(routeLayers);
            L.polyline(points, { color: line, weight: 4, interactive: false }).addTo(routeLayers);
            for (const stop of stops) {
                const xy = position(stop);
                if (xy)
                    marker(xy, stop.stnName || stop.stnCode, edge, 4, line, routeLayers).on("click", () =>
                        map.setView(xy, 11),
                    );
            }
        }
        if (here && next)
            L.polyline([here, next], { color: ink, weight: 3, dashArray: "5 6", interactive: false }).addTo(
                layers,
            );
        if (next) marker(next, "Next · " + station(t.upcomingStation), ink, 6, edge, routeLayers);
        const engine = here && trainMarker(t, here, t.trainNo + " · " + station(t.currentStation), true);
        const bounds = [...points, here, next].filter(Boolean);
        $("mapCount").textContent = here
            ? "Reported at " + station(t.currentStation)
            : "Reported position unavailable";
        $("mapHint").textContent =
            points.length > 1
                ? points.length + " mapped stops · Schematic route"
                : "Station reports · No GPS tracking";
        if (refit) fit(bounds);
        if (engine) animateReports(previous, [[t, engine]], stops);
    }
    function details(t) {
        back.hidden = false;
        $("railTitle").textContent = "Train " + t.trainNo;
        const info = node("div", null, "atlasInfo"),
            meta = schedule?.trainInfo;
        info.append(
            node("b", t.trainType || meta?.type || "Rail service"),
            node("h3", t.trainName || meta?.train_name || t.trainNo),
            node("small", "Journey date · " + t.journeyDate),
            node("span", station(t.currentStation) + " → " + station(t.upcomingStation)),
            node("small", "Last report · " + stamp(t.lastChangedAt)),
        );
        if (meta)
            info.append(
                node("span", [meta.from_stn_name, meta.to_stn_name].filter(Boolean).join(" → ")),
                node(
                    "small",
                    [
                        meta.total_distance != null ? meta.total_distance + " km" : null,
                        meta.travel_time,
                        meta.classes?.join(" · "),
                    ]
                        .filter(Boolean)
                        .join(" · "),
                ),
            );
        list.replaceChildren(info);
        if (!schedule) {
            list.append(
                node(
                    "p",
                    routeError
                        ? "No saved schedule available. Showing reported stations only."
                        : "Loading saved schedule…",
                ),
            );
            if (routeError) {
                const retry = node("button", "Retry schedule");
                retry.onclick = () => select(t);
                list.append(retry);
            }
            return;
        }
        list.append(node("p", "Saved schedule · " + schedule.route.length + " stops · IST", "routeLabel"));
        for (const stop of schedule.route) {
            const here = stop.stnCode === t.currentStation?.code;
            const item = node("button", null, here ? "stop here" : "stop");
            const times = node("span", null, "stopTimes");
            times.append(
                node(
                    "small",
                    "Day " +
                        (stop.day || "–") +
                        " · " +
                        (stop.arrival || "–") +
                        " / " +
                        (stop.departure || "–"),
                ),
                node("small", stop.distance != null ? stop.distance + " km" : ""),
            );
            item.append(
                node("span", (stop.stnName || stop.stnCode) + " · " + stop.stnCode, "trainName"),
                times,
            );
            const xy = position(stop);
            if (here) item.append(node("small", "Reported station"));
            item.disabled = !xy;
            if (xy)
                item.onclick = () => {
                    if (matchMedia("(max-width: 620px)").matches) {
                        showPanel(false);
                        $("indiaMap").focus({ preventScroll: true });
                    }
                    map.setView(xy, 12, { animate: false });
                    L.popup()
                        .setLatLng(xy)
                        .setContent(node("span", stop.stnName || stop.stnCode))
                        .openOn(map);
                };
            list.append(item);
        }
    }
    function render(refit = false, resetScroll = true, previous) {
        cancelAnimationFrame(animation);
        clearTimeout(trackTimeout);
        motionRevision++;
        workspace.querySelector(".atlasMap").classList.remove("travelling");
        const scroll = list.scrollTop;
        map.closePopup();
        layers.clearLayers();
        routeLayers.clearLayers();
        const journey = current();
        $("fitJourney").hidden = !journey;
        if (journey) {
            details(journey);
            drawJourney(journey, refit, previous);
        } else {
            const results = matches();
            showResults(results);
            drawNetwork(results, refit, previous);
        }
        list.scrollTop = resetScroll ? 0 : scroll;
    }
    async function select(t) {
        selected = key(t);
        showPanel(true);
        group = null;
        routeRequest?.abort();
        const controller = new AbortController();
        routeRequest = controller;
        schedule = null;
        routeError = false;
        render(false);
        try {
            const response = await fetch(
                "/api/v1/train-information/database/Consensus/" + encodeURIComponent(t.trainNo),
                { signal: controller.signal },
            );
            if (!response.ok) throw new Error();
            const result = await response.json();
            if (controller.signal.aborted) return;
            if (!result.data?.route?.length) throw new Error();
            schedule = result.data;
        } catch {
            if (controller.signal.aborted) return;
            routeError = true;
        }
        render(true);
    }
    function reset(clear) {
        routeRequest?.abort();
        selected = null;
        group = null;
        schedule = null;
        shown = 40;
        if (clear) {
            query.value = "";
            $("mappedOnly").checked = false;
            setCategories(true);
            showPanel(false);
        }
        render(true);
    }
    query.oninput = () => {
        showPanel(true);
        reset(false);
    };
    $("fitJourney").onclick = () => {
        if (matchMedia("(max-width: 620px)").matches) showPanel(false);
        render(true, false);
    };
    $("indiaView").onclick = () => reset(true);
    back.onclick = () => reset(false);
    function scheduleFallback() {
        clearTimeout(timer);
        if (loading || document.hidden) return;
        // Allow a slow provider sweep to finish before checking for a missed notification.
        const grace = stream?.readyState === 1 ? 15000 : 0;
        timer = setTimeout(refresh, Math.max(0, lastRead + refreshInterval + grace - Date.now()));
    }
    function disconnect() {
        clearTimeout(timer);
        stream?.close();
        stream = null;
        queuedRevision = null;
    }
    function connect() {
        if (document.hidden || stream) return;
        const status = $("atlasConnection");
        status.textContent = "RailJournal · Checking every minute";
        if (window.EventSource) {
            const source = new EventSource("/rail-atlas/events");
            stream = source;
            source.onmessage = event => {
                if (stream !== source) return;
                status.textContent = "RailJournal · Live sync";
                if (event.data === revision && sweep.dataset.state === "ok") return;
                if (loading) queuedRevision = event.data;
                else refresh();
            };
            source.onerror = () => {
                if (stream !== source) return;
                status.textContent = "RailJournal · Checking every minute";
                scheduleFallback();
            };
        }
        scheduleFallback();
    }
    async function refresh() {
        if (loading || document.hidden) return;
        loading = true;
        clearTimeout(timer);
        $("reloadAtlas").disabled = true;
        try {
            const response = await fetch("/api/v1/live-train-map", { cache: "no-store" });
            if (!response.ok) throw new Error();
            const { data } = await response.json();
            if (!Array.isArray(data?.trains)) throw new Error();
            revision = response.headers.get("X-Map-Revision");
            const first = !stampTime;
            const previous = first ? null : new Map(trains.map(t => [key(t), t]));
            trains = data.trains;
            categoryByType.clear();
            const totals = new Map();
            for (const train of trains) {
                const category = categoryFor(train);
                totals.set(category, (totals.get(category) || 0) + 1);
            }
            for (const [category, { total }] of categoryControls) {
                total.textContent = count(totals.get(category) || 0);
            }
            stampTime = data.lastSweepAt;
            sweep.dataset.state = data.stale ? "error" : "ok";
            sweep.textContent =
                (data.stale ? "Showing last available sweep · " : "Sweep · ") + stamp(stampTime);
            if (selected && !current()) {
                reset(false);
                sweep.textContent += " · Journey ended or no longer reported";
            } else render(false, false, previous);
        } catch {
            sweep.dataset.state = "error";
            sweep.textContent = stampTime
                ? "Refresh failed · Showing " + stamp(stampTime)
                : "Live map unavailable";
            if (!stampTime)
                list.replaceChildren(
                    node("p", "No snapshot available. Retry with the refresh button or check Health."),
                );
        } finally {
            loading = false;
            lastRead = Date.now();
            $("reloadAtlas").disabled = false;
            // A sweep may have completed while an older response was still downloading.
            const pending = queuedRevision;
            queuedRevision = null;
            if (
                pending &&
                pending !== "0" &&
                pending !== revision &&
                (!pending.startsWith("failed-") || sweep.dataset.state === "ok")
            )
                refresh();
            else scheduleFallback();
        }
    }
    $("reloadAtlas").onclick = refresh;
    document.addEventListener("visibilitychange", () => (document.hidden ? disconnect() : connect()));
    window.addEventListener("pagehide", disconnect);
    window.addEventListener("pageshow", connect);
    new ResizeObserver(() => map.invalidateSize({ animate: false })).observe($("indiaMap"));
    new MutationObserver(() => render(false, false)).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-tone", "data-palette"],
    });
    fit([]);
    connect();
})();
