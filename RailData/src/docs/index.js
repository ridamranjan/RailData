"use strict";

const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { load } = require("cheerio");
const { ApiError } = require("../common/error");
const { errorResponse } = require("../common/response");
const { providers } = require("../api/v1/train-information/request");

const base = "/api/v1/train-information";
const {categories}=require("../api/v1/trains-by-category/request");
const coachLayout=require("../api/v1/coach-layout/request");
const fare=require("../api/v1/train-fare/request");
const { routes } = require("../server/registry");
const exampleData = require("./examples");
const pages = new Map();
function add(slug, title, group, body, badge = "") {
    pages.set(slug, { title, group, body, badge });
}

add("", "Introduction", "Getting started", `
<p>Explore train schedules and routes from five providers, or combine their results with Consensus.</p>
<a class="docAction" href="/api-docs/quick-start">Quick start →</a> <a class="docAction" href="/playground">Open playground ↗</a>
<h2>Available endpoints</h2>
<table><thead><tr><th>Operation</th><th>REST route</th></tr></thead><tbody>
${routes.map(({slug,title,suffix:path,method})=>`<tr><td><a href="/api-docs/${slug}">${title} →</a></td><td><b>${method}</b> /api/v1/${slug}${path}</td></tr>`).join("")}
</tbody></table><p>Pages marked Planned describe unavailable operations. Their inputs and response formats have yet to be defined.</p>`);
add("installation","Installation","Getting started",`
<p>Install Node.js 22.13 or newer. From the RailData directory containing package.json, run these commands.</p>
<pre>npm ci
npm start</pre><p>Open the <a href="/playground">playground</a> and follow the <a href="/api-docs/quick-start">quick start</a>.</p>`);
add("quick-start","Quick start","Getting started",`
<h2>1. Choose a provider</h2><p>Open <a href="/api-docs/train-information">Train information</a>, select a provider and click Try in Playground.</p>
<h2>2. Request a timetable</h2><p>Enter a five-digit train number and click Run request. This example uses Consensus for train 12345.</p>
<pre data-example>curl "http://127.0.0.1:3000${base}/request/Consensus/12345"</pre>
<h2>3. Compare sources</h2><p>Open <a href="/playground#comparison">Comparison</a> to see which provider supplied each field.</p>`);

function examples(path, available, slug) {
    const summary = slug !== "train-information" && available;
    const url = "http://127.0.0.1:3000" + path.replace(":layout","SL-72?seat=7").replace(":from/:to",slug==="station-routes"?"HWH/BHP?via=BWN":"HWH/GHY?via=NJP").replace(":stationCode",slug === "station-timetable" ? "ST" : "ASN").replace(":query",(exampleData[slug]?.data?.query ?? "") + "?count=10").replace(":provider",slug === "station-amenities" ? "RailDrishti" : summary ? "NTES" : "Consensus").replace(":trainNo",slug==="live-train-status"?"12010":summary && !["train-history","average-train-delay","live-train-status"].includes(slug) ? "22824" : "12345").replace(":category","rajdhani?count=10").replace(":trainName","bbs?count=10");
    const response = available ? exampleData[slug] : exampleData.unavailable;
    return `<h2>Code examples</h2>
    <div class="docTools"><button aria-pressed="true" data-lang="curl">cURL</button><button aria-pressed="false" data-lang="js">JavaScript</button><button aria-pressed="false" data-lang="py">Python</button><button data-copy="request">Copy</button></div>
    <pre id="curl" data-example>curl "${url}"</pre>
    <pre id="js" data-example hidden>const response = await fetch("${url}");
const result = await response.json();
console.log(result);</pre>
    <pre id="py" data-example hidden>import json
from urllib.request import urlopen
from urllib.error import HTTPError

try:
    with urlopen("${url}", timeout=130) as response:
        print(json.load(response))
except HTTPError as error:
    print(json.load(error))</pre>
    <h2>Expected response</h2>
    <div class="docTools"><b>${available ? "200 OK" : "404 Not Found"} · JSON</b><button data-copy="response">Copy</button></div>
    <pre id="response">${JSON.stringify(response,null,2)}</pre>
    ${slug==="live-train-map" ? "<p>Example with one journey. The endpoint returns the complete snapshot.</p>" : slug==="coach-layout" ? "<p>Seat 7 is the side lower berth in bay 1.</p>" : slug==="live-train-status" ? "<p>NTES shows an example completed journey. Other provider examples are excerpts. Sequential uses the first successful provider's format.</p>" : slug === "station-amenities" ? "<p>Illustrative values. The station profile can supply a missing category. Missing or invalid fields are null. Zero and false are reported explicitly.</p>" : slug === "station-timetable" ? "<p>Live Provider returns one source with missing values set to null. Sequential tries NTES, RailTribe, eTrain and ConfirmTKT until one succeeds. An explicit date restricts Sequential to dated boards. Consensus fills missing fields on matching NTES stops, using RailTribe as the base if NTES fails. Weekly boards never add trains to a dated result. RailTribe supports today and tomorrow. eTrain and ConfirmTKT are weekly and do not accept dates. Each provider attempted costs one usage unit.</p>" : ["station-by-code","station-location-on-map"].includes(slug) ? "<p>Invalid codes return 400. Unknown codes return 404.</p>" : ["stations-by-name","station-autocomplete"].includes(slug) ? "<p>Each match includes state, district and railway zone code. Missing or invalid details are null. No matches return an empty stations array.</p>" : slug === "trains-by-category" ? "<p>Illustrative result. Unknown schedule fields are null.</p>" : slug === "train-autocomplete" ? "<p>No matches return an empty trains array.</p>" : slug==="fog-affected-trains" ? "<p>Illustrative single-train scan.</p>" : slug==="cancelled-trains" ? "<p>Example of a finished scan with one failed lookup.</p>" : ["train-history","average-train-delay"].includes(slug) ? "<p>One stop shown. Delays are in minutes.</p>" : summary ? "<p>Running days start on Monday. Unavailable values can be null.</p>" : available ? "<p>Stops appear in route order. Running days start on Monday. Unavailable values can be null. The first arrival and last departure use two dashes.</p>" : ""}
    <a href="/api-docs/status-codes">Status codes and errors →</a>`;
}
for (const {slug,title,suffix,description} of routes) {
    const path = "/api/v1/" + slug + suffix;
    if (slug==="coach-layout") {
        add(slug,title,"Trains",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=coach-layout&amp;mode=layout&amp;layout=SL-72&amp;seat=7">Try in Playground</a>
        <h2>Parameters</h2><table><tbody>
        <tr><th>layout</th><td>${coachLayout.variants.join(", ")}. Class alone selects the first listed capacity for that class.</td></tr>
        <tr><th>seat</th><td>Optional seat number from 1 through the coach capacity. Omit it to get the full layout with selectedSeat set to null.</td></tr>
        </tbody></table><p>Sections are numbered bays or rows. Each seat includes its number, type and label. aisleAfter gives the number of positions before the aisle. Invalid seat numbers return 400. Unsupported layouts return 404. A successful request costs one unit.</p>
        <h2>Live provider</h2><p>Use a five-digit train number. Each request uses only the chosen provider. NTES formations refresh after 15 minutes per journey date. EaseMyTrip and TrainMate formations refresh after 24 hours. Failed lookups are never cached. NTES accepts an optional origin date in YYYY-MM-DD format and defaults to today in India. Its coachPosition includes the engine when listed. EaseMyTrip returns numbered coaches and published seat map labels. TrainMate returns its sequence in order. The latter two are undated and may differ from the actual formation.</p>
        ${Object.entries(exampleData.coachProviders).map(([name,sample])=>`<details><summary>${name}</summary>
        <pre>GET /api/v1/coach-layout/request/${name}/12010</pre>
        <a href="/playground?endpoint=coach-layout&amp;mode=request&amp;provider=${name}&amp;trainNo=12010">Try ${name}</a>
        <pre>${JSON.stringify(sample,null,2)}</pre></details>`).join("")}
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug==="trains-between-stations" || slug==="station-routes") {
        const routesPage=slug==="station-routes";
        add(slug,title,routesPage?"Stations":"Trains",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;from=HWH&amp;to=${routesPage?"BHP&amp;via=BWN":"GHY&amp;via=NJP"}">Try in Playground</a>
        <h2>Parameters</h2><table><tbody>
        <tr><th>from / to</th><td>Required boarding and destination station codes, in travel order.</td></tr>
        <tr><th>via</th><td>Optional intermediate stop code. All station codes must be distinct.</td></tr>
        <tr><th>date</th><td>Optional boarding date in IST (YYYY-MM-DD). Omit for all weekly services. Unknown running days are excluded on dated searches.</td></tr>
        </tbody></table><p>${routesPage?"The count is the number of distinct routes. Stations include both endpoints. Routes with more trains appear first, then the fastest minimum time. The example shows one group. A missing index returns 503. Build it with npm run index:consensus.":"Days of run apply at boarding. Arrival day 1 means the same day."} Distance and duration cover only the selected segment. Each train appears once. One usage unit per nonempty result. No matches return an empty list. Invalid parameters return 400.</p>
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug==="fog-affected-trains") {
        add(slug,title,"Service updates",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=fog-affected-trains&amp;mode=request">Try in Playground</a>
        <h2>Journey date</h2><p>Optional <code>?date=YYYY-MM-DD</code> defaults to today in India. Invalid dates return 400. Missing, expired or unpublished scans return 404.</p>
        <h2>Evidence</h2><p><code>NTES</code> means the disruption explicitly cites fog. <code>winter_schedule</code> means a full cancellation matches a train, date and applicable weekday in the <a href="${exampleData[slug].data.scheduleSource}">2026–27 winter list</a>. It does not confirm fog conditions that day.</p>
        <p>Each train counts once. Scan completion describes the underlying scan only. Zero matches cannot rule out other fog disruptions.</p>
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug==="cancelled-trains") {
        add(slug,title,"Service updates",`<p>${description} Each train counts once in the total and can appear in multiple lists.</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=cancelled-trains&amp;mode=request">Try in Playground</a>
        <h2>Query parameters</h2><p>Optional <code>date</code> in YYYY-MM-DD format defaults to today in India.
        New dates become available after the scan finishes. Missing, unpublished and expired dates return 404. Reports are kept for 30 past days plus today and future dates. Check <code>scan.complete</code> before interpreting counts. Full cancellations use <code>cancelledSegment</code> with the value <code>Full</code>. Partial cancellations include the affected stations. Empty train type, source update time and reason fields are omitted.</p>
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug==="live-train-map") {
        add(slug,title,"Live tracking",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=live-train-map&amp;mode=request">Try in Playground</a>
        <h2>Parameters</h2><p>None. RailData refreshes every minute while the server is running. Rail Atlas receives a notification as soon as each sweep completes. After a failed refresh, RailData retries on the next one-minute cycle and may serve the last complete snapshot for up to 15 minutes from its source sweep time, marked with data.stale. The endpoint returns 503 if no usable snapshot is available. A successful request uses one unit.</p>
        <a class="docAction" href="/rail-atlas">Open Rail Atlas</a><h2>Reading the map</h2><p>count includes every reported journey. mappedCount includes journeys with current station coordinates. The same train number can run on multiple origin dates. Missing stations or coordinates are null. The next station may be a non-stop.</p>
        <p>lastSweepAt is the RailJournal snapshot time in IST. lastChangedAt uses the latest station report time at minute precision. These are station locations, not exact GPS readings. Preview loads OpenStreetMap tiles. Unexpected parameters return 400. An unavailable or stale feed returns 503.</p>
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug==="live-train-status") {
        const choices=[...require("../api/v1/live-train-status/request").providers,"Sequential","Consensus"];
        add(slug,title,"Live tracking",`<p>${description}</p>
        <div class="providerPills">${choices.map((name,i)=>`<button data-provider="${name}" aria-pressed="${i===0}">${name}</button>`).join("")}</div>
        <div class="routeLine"><b>GET</b> <code id="docRoute">${path.replace(":provider","NTES")}</code></div>
        <a id="tryProvider" class="docAction" href="/playground?endpoint=live-train-status&amp;mode=request&amp;provider=NTES&amp;trainNo=12010">Try in Playground</a>
        <h2>Parameters</h2><table><tbody><tr><th>trainNo</th><td>Five digits, including leading zeros.</td></tr>
        <tr><th>provider</th><td>Sequential tries providers until one succeeds. Consensus queries dated sources in parallel and selects the most corroborated status and exact station. locationAgreement lists the selected source, successful reports, and whether the location was confirmed by multiple sources. Each attempt costs one request.</td></tr>
        <tr><th>date</th><td>Optional start date in YYYY-MM-DD format, today in IST or the previous four days. Defaults to today. WhereIsMyTrain serves the latest undated timeline from whereismytrain.org.in and is skipped for explicit dates.</td></tr></tbody></table>
        <h2>Reading the route</h2><p>NTES returns a timeline of stoppage and intermediate stations. The current station index starts at 1. Progress uses distance travelled. Completed journeys count the destination as passed and keep it marked current. Spot Your Train supplies coach order, numbers and classes. Unpublished coach fields are omitted. Missing formations return an empty array. Missing update times are null. Times are IST. Upcoming actual values are forecasts. Intermediate scheduled times are estimated from distance between stops. Average speed excludes scheduled dwell time. Train delay is in minutes, using the reported delay or the mean observed deviation when absent.</p>
        <p>The flat route preserves station order. In groupedRoute, each scheduled stop contains an Intermediate array with the pass-through stations that follow it. RailRestro serves today and yesterday. RailJournal reports the current and upcoming stations from its active-train snapshot. Its route can be partial and halt types can be null. Missing journeys return 404.</p>
        <template id="liveStandard">${JSON.stringify(exampleData.liveStandard)}</template>
        ${examples(path,true,slug)}`,"GET");
        continue;
    }
    if (slug === "station-timetable") {
        add(slug,title,"Stations",`<p>${description} Each provider’s schedule is reused for up to 24 hours. Times reflect the NTES schedule, including any services subsequently cancelled.</p>
        <div class="providerPills">${["NTES","RailTribe","eTrain","ConfirmTKT","Sequential","Consensus"].map((name,i)=>`<button data-provider="${name}" aria-pressed="${i===0}">${name}</button>`).join("")}</div>
        <div class="routeLine"><b>GET</b> <code id="docRoute">${path.replace(":provider","NTES")}</code></div>
        <a id="tryProvider" class="docAction" href="/playground?endpoint=station-timetable&amp;mode=request&amp;provider=NTES&amp;stationCode=ST">Try in Playground</a>
        <h2>Parameters</h2><table><tbody><tr><th>stationCode</th><td>Required station code, such as ST for Surat.</td></tr>
        <tr><th>date</th><td>Optional YYYY-MM-DD query parameter. Yesterday, today (default) or tomorrow in IST.</td></tr></tbody></table>
        ${examples(path,true,slug)}`, "GET");
        continue;
    }
    if (slug==="pnr-status") {
        add(slug,title,"Trains",`<p>${description}</p>
        <div class="routeLine"><b>POST</b> <code id="docRoute">${path}</code></div>
        <a id="tryProvider" class="docAction" href="/playground?endpoint=pnr-status&amp;mode=request">Try in Playground</a>
        <h2>Live Provider</h2>
        <p>Indian Railways uses the same server-side CAPTCHA helper as train information. Indian Railways returns grouped train, journey, chart, booking and passenger details. redBus has its own response format at <code>/api/v1/pnr-status/request/redBus</code>. Use <code>/api/v1/pnr-status/request/eRail</code> for eRail’s live status and booking codes. ConfirmTKT also has a provider-specific response.</p>
        <p>All providers accept a ten-digit PNR string as the <code>pnr</code> field in a JSON body.</p>
        <h2>Sequential</h2><p>POST the same JSON to <code>/api/v1/pnr-status/request/Sequential</code>. RailData tries one provider at a time and returns the first successful result in its provider format. Each attempt costs one usage unit.</p>
        <p>Providers with successful lookups since startup run fastest first, based on their latest successful response time. Providers without timings follow the benchmark order by median response time (ConfirmTKT, eRail, Indian Railways, redBus).</p>
        <h2>Consensus</h2><p>POST the same JSON to <code>/api/v1/pnr-status/request/Consensus</code>. All four providers run in parallel for four usage units. The response lists contributing providers. One matching result is enough.</p>
        <p>RailData groups bookings by train and passenger count, then matches the journey date when available. A tie between bookings or dates returns 409. For each passenger in order, the most frequent reported status wins. Conflicting statuses set <code>disputed</code> to true. Ties and missing fields return null.</p>
        <p>Sequential and Consensus use successful bookings even when other providers fail. If no booking succeeds and a provider explicitly reports a missing booking, the response is 404 with <code>X-PNR-Result: not-found</code>. If every provider fails, the first provider error is returned.</p>
        <p>RailData does not log or cache PNR lookups or save results. Health checks use only <code>1234567890</code> for every provider, Sequential and Consensus.</p>
        <div class="providerPills"><button data-provider="IndianRailways" aria-pressed="true">Indian Railways</button><button data-provider="Sequential" aria-pressed="false">Sequential</button><button data-provider="Consensus" aria-pressed="false">Consensus</button></div>
        <h2>Code examples</h2><div class="docTools"><button aria-pressed="true" data-lang="curl">cURL</button><button data-lang="js">JavaScript</button><button data-lang="py">Python</button><button data-copy="request">Copy</button></div>
        <pre id="curl" data-example>${exampleData.directPnr.cURL.replace("PROVIDER","IndianRailways")}</pre><pre id="js" data-example hidden>${exampleData.directPnr.JavaScript.replace("PROVIDER","IndianRailways")}</pre>
        <pre id="py" data-example hidden>${exampleData.directPnr.Python.replace("PROVIDER","IndianRailways")}</pre>
        <h2>Consensus response</h2><pre id="consensusResponse">${JSON.stringify(exampleData.consensusPnr,null,2)}</pre>
        <h2>Indian Railways response</h2><pre id="response">${JSON.stringify(exampleData.indianRailwaysPnr,null,2)}</pre>
        <h2>ConfirmTKT response</h2><pre>${JSON.stringify(exampleData.confirmTktPnr,null,2)}</pre>
        <h2>eRail response</h2><pre>${JSON.stringify(exampleData.eRailPnr,null,2)}</pre>
        <h2>redBus response</h2><pre>${JSON.stringify(exampleData.redBusPnr,null,2)}</pre>`,"POST");
        continue;
    }
    if (slug==="reservation-chart") {
        add(slug,title,"Trains",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=reservation-chart&amp;mode=request&amp;trainNo=12345&amp;boardingStation=HWH&amp;class=3A&amp;coach=B1">Try in Playground</a>
        <h2>Parameters</h2><table><tbody>
        <tr><th>trainNo</th><td>Five digits including leading zeros.</td></tr>
        <tr><th>boardingStation</th><td>Boarding station code, e.g. HWH.</td></tr>
        <tr><th>date</th><td>Journey date in YYYY-MM-DD. Defaults to today in India.</td></tr>
        <tr><th>chart</th><td>1 or 2 for first or second chart vacancies. Defaults to latest prepared.</td></tr>
        <tr><th>class</th><td>Optional class code. Default includes all classes.</td></tr>
        <tr><th>coach</th><td>Optional coach such as B1 to filter vacancies and include berth occupancy. ALL requests every matching coach and can take longer.</td></tr></tbody></table>
        <p>IRCTC reports current coach occupancy separately from chart-specific vacancies. A vacant segment covers only the listed stations. The coach list always shows the whole train. Times are IST. Example abbreviated to one coach and berth.</p>
        <p>Unprepared charts return 422. Check partial and unavailable for missing sections. SQLite keeps complete charts across restarts until scheduled destination arrival in IST, adjusted for any recorded destination delay at fetch time. Missing schedules skip caching. Latest-chart requests check for the second chart near departure. If refresh fails the previous complete chart remains available until expiry. Temporary failures are retried once. The playground maps current occupancy in green (vacant), amber (partial), red (full) and gray (unknown or disabled). Select a berth to inspect its segments. Each successful response costs one unit.</p>
        ${examples("/api/v1/reservation-chart/12345/HWH?class=3A&amp;coach=B1",true,slug)}`,"GET");
        continue;
    }
    if (slug==="train-fare" || slug==="seat-availability") {
        add(slug,title,"Trains",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;trainNo=12345&amp;from=HWH&amp;to=GHY&amp;class=3A&amp;quota=GN">Try in Playground</a>
        <h2>Parameters</h2><table><tbody>
        <tr><th>trainNo</th><td>Five digits, including any leading zero.</td></tr>
        <tr><th>from, to</th><td>Boarding and destination codes in travel order.</td></tr>
        <tr><th>class</th><td>Required query parameter. ${fare.classes.join(", ")}.</td></tr>
        <tr><th>quota</th><td>Defaults to GN. ${fare.quotas.join(", ")}.</td></tr>
        <tr><th>date</th><td>YYYY-MM-DD, today in India by default. Past dates are rejected.</td></tr></tbody></table>
        <h2>Live providers</h2>
        <p>Use <code>/api/v1/${slug}/request/:provider/:trainNo/:from/:to</code>. The short route uses IndianRailways and may prompt for a manual CAPTCHA. Each successful lookup costs one unit.</p>
        ${["IndianRailways","ConfirmTKT","ixigo"].map(provider=>`<a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;provider=${provider}&amp;trainNo=12345&amp;from=HWH&amp;to=GHY&amp;class=3A&amp;quota=GN">${provider}</a>`).join(" ")}
        <p>${slug==="train-fare"?"ConfirmTKT and ixigo report the normal full-route GN fare only. Omit date. Their responses include date set to null and an empty breakdown. Normal fares are cached for 24 hours, Tatkal for 15 minutes and dynamic or Premium Tatkal fares for 5 minutes.":"ConfirmTKT supports route segments with GN or TQ. ixigo supports the full route with GN only. Both return calendar entries from the requested date. ConfirmTKT lookups and Indian Railways predictions share a calendar. Each source expires independently. Seat calendars are cached for 60 seconds, or 15 seconds for Tatkal and Premium Tatkal."} SQLite retains successful responses across restarts. Simultaneous identical requests share a provider lookup. Provider snapshots may be older.</p>
        ${slug==="seat-availability" ? "<p>Request and calendar dates use YYYY-MM-DD. Status values are AVAILABLE, RAC, WAITLIST, NOT_AVAILABLE, REGRET, CANCELLED, BOOKING_CLOSED and UNKNOWN. rawStatus preserves the source text. canBook is inferred from status and does not guarantee a seat. Indian Railways uses ConfirmTKT predictions for the same GN or TQ journey, date and status. For provider estimates, predictionProvider identifies the source and predictionFor gives the position used. When predictionExactMatch is false, the percentage applies to that different position. Missing estimates are null. The requested date may differ from the first returned date. An empty list means no dates were reported. Statuses can change before booking. Sample dates and statuses are illustrative.</p>" : "<p> The sample prices and date are illustrative. Missing charges are null. The default example uses Indian Railways. A quote does not guarantee availability.</p>"}
        <p>Invalid parameters return 400. Unknown trains or stations return 404. A rejected journey combination returns 422.</p>
        ${examples("/api/v1/"+slug+"/12345/HWH/GHY?class=3A&amp;quota=GN",true,slug)}`,"GET");
        continue;
    }
    if (slug === "live-station") {
        add(slug,title,"Stations",`<p>${description}</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=live-station&amp;mode=request&amp;stationCode=ST">Try in Playground</a>
        <h2>Parameters</h2><table><tbody><tr><th>stationCode</th><td>Required station code in the path.</td></tr>
        <tr><th>to</th><td>Optional onward station code. Must differ from the origin.</td></tr>
        <tr><th>hours</th><td>Whole hours from 1 to 8. Default window is 8 hours.</td></tr>
        <tr><th>minutes</th><td>0 to 59. At 8 hours, minutes must be zero. Total duration must be 60–480 minutes.</td></tr></tbody></table>
        <p>NTES supplies an eight-hour board. Shorter windows use departure time or arrival at a terminal. Untimed rows appear only on the full board. Boards refresh every five minutes for 30 minutes after last use.</p>
        <p>Arrival and departure each use a single NTES Live Station cell for actual, scheduled and delay (IST). When estimated is true, actual is a forecast. SRC and DSTN mark journey boundaries. Cancelled services have cancelled set to true, otherwise null.</p>
        <p>Station names come from the station directory. classesSource identifies NTES or a matching consensus schedule used for missing classes. Missing classes are empty. totalTrains and count reflect the filtered list. A successful request costs one unit, including an empty board.</p>
        ${examples("/api/v1/live-station/ST?hours=1&amp;minutes=30&amp;to=BRC",true,slug)}`, "GET");
        continue;
    }
    if (slug === "station-by-code" || slug === "station-location-on-map") {
        add(slug,title,"Stations",`<p>${description} For partial matches use <a href="/api-docs/station-autocomplete">Station autocomplete</a>.</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;stationCode=ASN">Try in Playground</a>
        <h2>Parameters</h2><table><tbody><tr><th>stationCode</th><td>Required path parameter. Use 1–5 letters or digits beginning with a letter. Case insensitive.</td></tr></tbody></table>
        ${examples(path,true,slug)}`, "GET");
        continue;
    }
    if (slug === "station-amenities") {
        add(slug,title,"Stations",`<p>${description} The Default endpoint type uses Rail Drishti for the station summary. Indian Railways passenger amenities reports add platform fans and lifts, taps and hand pumps, food plaza, electronic train indication and parking information where reported. Eastern Railway and East Coast Railway records confirm reservation windows at selected stations. These figures reflect published inventories and may be dated. When no other information is available, a result can contain just the 2023–24 station category. Unreported values are null.</p>
        <div class="routeLine"><b>GET</b> <code id="docRoute">/api/v1/station-amenities/request/RailDrishti/:stationCode</code></div>
        <a class="docAction" href="/playground?endpoint=station-amenities&amp;mode=request&amp;provider=RailDrishti&amp;stationCode=ASN">Try in Playground</a>
        <h2>Parameters</h2><table><tbody><tr><th>stationCode</th><td>1–5 letters or digits starting with a letter, case insensitive. For example, ASN or NDLS.</td></tr>
        <tr><th>provider</th><td>RailDrishti with IRPSM and zonal reports</td></tr></tbody></table>
        ${examples(path,true,slug)}`, "GET");
        continue;
    }
    if (slug.endsWith("-autocomplete") || slug === "stations-by-name") {
        const station = slug !== "train-autocomplete";
        add(slug,title,station ? "Stations" : "Schedules",`<p>${description} Run <code>npm run sync:${station ? "amenities" : "trains"}</code> to populate a new directory.</p>
        <div class="routeLine"><b>GET</b> <code>${path}</code></div>
        <a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;query=${exampleData[slug].data.query}">Try in Playground</a>
        <h2>Parameters</h2><table><thead><tr><th>Name</th><th>Location</th><th>Accepted values</th></tr></thead>
        <tbody><tr><td>query</td><td>Path</td><td>1–160 characters. ${slug === "stations-by-name" ? "Try Howrah or New Delhi." : station ? "Try NDLS or New Delhi." : "Keep leading zeros."} Encode spaces as %20.</td></tr>
        <tr><td>count</td><td>Query</td><td>Optional, 1–100. Defaults to 10.</td></tr></tbody></table>
        ${examples(path,true,slug)}`, "GET");
        continue;
    }
    const byCategory = slug === "trains-by-category";
    const byName = slug === "trains-by-name";
    const individual = slug !== "train-information";
    const choices = ["Consensus", "Seqential", ...providers];
    add(slug,title,"Schedules",`<p>${description}</p>
    ${individual ? `<p>Endpoint type · Default</p>
    <div class="routeLine"><b>GET</b> <code>${path}</code></div>
    <a class="docAction" href="/playground?endpoint=${slug}&amp;mode=request&amp;${byCategory ? "category=rajdhani" : byName ? "trainName=bbs" : ["train-history","average-train-delay"].includes(slug) ? "trainNo=12345" : "trainNo=22824"}">Try in Playground</a>` :
    `<div class="providerPanel">
        <div class="providerHeading"><strong>Provider</strong><small>${choices.length} options</small></div>
        <div class="providerPills" role="group" aria-label="Provider">
        ${choices.map((name,i)=>`<button data-provider="${name}" aria-pressed="${i===0}">${name}</button>`).join("")}
        </div>
        <div class="routeLine"><b>GET</b> <code id="docRoute">${path.replace(":provider",choices[0])}</code></div>
        <a id="tryProvider" class="docAction" href="/playground?endpoint=${slug}&amp;mode=combined&amp;provider=${choices[0]}&amp;trainNo=12345">Try in Playground</a>
    </div>`}
    ${individual ? "" : `<h2>Saved Consensus</h2>
    <p>Read a saved route without contacting providers. NTES, RailYatri and ConfirmTKT refresh weekly. eRail refreshes monthly. IndianRailways contributes on demand. Failed refreshes retain the last successful schedule. The response has the same fields as live Consensus. Missing schedules return 404.</p>
    <div class="routeLine"><b>GET</b> <code>/api/v1/train-information/database/Consensus/:trainNo</code></div>
    <a class="docAction" href="/playground?endpoint=train-information&amp;mode=combined&amp;saved=1&amp;trainNo=12345">Try saved Consensus</a>`}
    <h2>Path parameters</h2>
    <table><thead><tr><th>Name</th><th>Type</th><th>Required</th><th>Accepted values</th></tr></thead><tbody>
    ${individual ? "" : `<tr><td>provider</td><td>string</td><td>Yes</td><td>${choices.join(", ")} (case insensitive)</td></tr>`}
    ${byCategory ? `<tr><td>category</td><td>string</td><td>Yes</td><td>Case insensitive. Choose ${categories.join(", ")}.</td></tr>` : byName ? "<tr><td>trainName</td><td>string</td><td>Yes</td><td>1–160 characters. Case insensitive. Encode spaces as %20.</td></tr>" :
        "<tr><td>trainNo</td><td>string</td><td>Yes</td><td>Five digits except 00000. Keep leading zeros.</td></tr>"}
    </tbody></table>
    ${slug==="train-history" ? "<h2>Journey date</h2><p>Optional <code>?date=YYYY-MM-DD</code> uses the start date at the origin in IST. Defaults to two days ago. Today and the previous four days can be requested from RailYatri. Older journeys are available if previously saved. Future or invalid dates return 400. Missing or unfinished journeys return 404.</p>" : ""}
    ${byName || byCategory ? "<h2>Query parameters</h2><p><code>count</code> limits results to 1–100 trains. The default is 10. Each block of up to 10 successful results costs 1× API usage. Zero results cost nothing. The X-API-Usage header reports the total.</p>" : ""}
    ${examples(path,true,slug)}`, "GET");
}
add("status-codes","Status codes","Reference",`
<p>Check the HTTP status and the JSON success flag. Errors include a code and a message.</p>
<pre>${JSON.stringify(errorResponse(new ApiError("TRAIN_NOT_FOUND")),null,2)}</pre>
<table><tbody>${Object.entries({200:"Success",400:"Invalid train number or provider",404:"Record or route not found",405:"Method not allowed. PNR status requires POST.",500:"Internal server error",502:"Upstream error",503:"Service unavailable or CAPTCHA required",504:"Provider timeout"}).map(([code,text])=>`<tr><th>${code}</th><td>${text}</td></tr>`).join("")}</tbody></table>`);

// Use the playground catalog so every planned operation has a matching page.
const $ = load(readFileSync(join(__dirname,"../../frontend/playground/index.html"),"utf8"));
$("#endpoint optgroup option").each((_,option)=>{
    const slug = $(option).val();
    if (pages.has(slug)) return;
    const path = "/api/v1/" + slug + ($(option).attr("data-example") || "");
    const parameters = $(option).attr("data-parameters") || "No parameters are defined yet.";
    add(slug,$(option).text(),$(option).parent().attr("label"),`
    <p>This operation is planned. No handler is registered. The example shows how the server responds to a lookup today.</p>
    <h2>Planned parameters</h2><p>${parameters}</p>${examples(path,false)}`, "Planned");
});

const groups = Map.groupBy(pages, ([,page])=>page.group);
const sidebar = Array.from(groups,([group,items])=>`<section><small>${group}</small>
        ${items.map(([key,p])=>`<a href="/api-docs${key ? "/" + key : ""}">${p.title}${p.badge ? `<b class="${p.badge}">${p.badge}</b>` : ""}</a>`).join("")}</section>`).join("");

function render(template, slug) {
    const page = pages.get(slug);
    const href = 'href="/api-docs' + (slug ? "/" + slug : "") + '"';
    const links = sidebar.replace(href, href + ' aria-current="page"');
    return template.replace("<title>",`<title>${page.title} · `)
        .replace("<!-- sidebar -->",links)
        .replace("<!-- page -->",`<small>${page.group} / ${page.badge || "RailData"}</small><h1>${slug ? page.title : "API documentation"}</h1>${page.body}`);
}
module.exports = {pages,render,exampleData};
