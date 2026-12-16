"use strict";

const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { load } = require("cheerio");
const { ApiError } = require("./common/error");
const { errorResponse } = require("./common/response");
const { providers } = require("./api/v1/train-information/request");

const base = "/api/v1/train-information";
const routes = [
    ["train-information", "Train information", "/request/:provider/:trainNo",
        "Get a train’s timetable, running days, travel classes and route. Choose Consensus to combine five sources or select an individual provider."],
    ["train-by-number", "Train by number", "/request/:provider/:trainNo",
        "Look up a train’s number, name, running days and type. For the complete schedule, use <a href='/api-docs/train-information'>Train information</a>."]
];
const pages = new Map();
function add(slug, title, group, body, badge = "") {
    pages.set(slug, { title, group, body, badge });
}

add("", "Introduction", "Getting started", `
<p>Explore train schedules and routes from five providers, or combine their results with Consensus.</p>
<a class="docAction" href="/api-docs/quick-start">Quick start →</a> <a class="docAction" href="/playground">Open playground ↗</a>
<h2>Available endpoints</h2>
<table><thead><tr><th>Operation</th><th>REST route</th></tr></thead><tbody>
${routes.map(([slug,title,path])=>`<tr><td><a href="/api-docs/${slug}">${title} →</a></td><td><b>GET</b> /api/v1/${slug}${path}</td></tr>`).join("")}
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

const sample = {
    success:true, data:{
        trainInfo:{train_no:"12345",train_name:"SARAIGHAT EXP",from_stn_name:"HOWRAH JN",from_stn_code:"HWH",
            to_stn_name:"GUWAHATI",to_stn_code:"GHY",from_time:"16:05",to_time:"09:40",travel_time:"17:35 hrs",
            running_days:"1111111",type:"SUPERFAST",train_name_hindi:null,type_code:"SUF",total_distance:998,
            destination_day:2,classes:["1A","2A","3A","SL","GEN","PWD"],pantry_type:"PC"},
        route:[{stnCode:"HWH",stnName:"HOWRAH JN",arrival:"--",departure:"16:05",halt:"0 min",haltMinutes:0,
            distance:"0",day:"1",platform:15,coordinates:{latitude:22.584058,longitude:88.340979},
            stationNameHindi:"हावड़ा जं",division:"HWH",daysOfArrival:"DAILY",directionChangeCount:0}]
    }
};
const numberSample = {success:true,data:{query:"22824",count:1,trains:[
        {trainNo:"22824",trainName:"BBS TEJAS RAJ",daysOfRun:"TUE, WED, THU, SAT",trainType:"RAJDHANI"}
    ]}};
const exampleData = {
    unavailable: errorResponse(new ApiError("NOT_FOUND")),
    "train-information": sample,
    "train-by-number": numberSample,
    errors: [
        ["Invalid train number","request/NTES/00000","INVALID_TRAIN_NUMBER"],
        ["Unknown provider","request/Unknown/12345","BAD_REQUEST"],
        ["Missing train","database/NTES/99999","TRAIN_NOT_FOUND"],
        ["CAPTCHA required","request/IndianRailways/12345","CAPTCHA_REQUIRED"],
        ["Provider unavailable","request/NTES/12345","SERVICE_UNAVAILABLE"]
    ].map(([title,path,code])=>({title,path,output:errorResponse(new ApiError(code))}))
};
function examples(path, available, summary = false) {
    const url = "http://127.0.0.1:3000" + path.replace(":provider",summary ? "NTES" : "Consensus").replace(":trainNo",summary ? "22824" : "12345");
    const response = summary ? numberSample : available ? sample : errorResponse(new ApiError("NOT_FOUND"));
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
    ${summary ? "<p>Running days start on Monday. Unavailable values can be null.</p>" : available ? "<p>Stops appear in route order. Running days start on Monday. Unavailable values can be null. The first arrival and last departure use two dashes.</p>" : ""}
    <a href="/api-docs/status-codes">Status codes and errors →</a>`;
}
for (const [slug,title,suffix,description] of routes) {
    const path = "/api/v1/" + slug + suffix;
    const byNumber = slug === "train-by-number";
    const choices = byNumber ? ["NTES", ...providers.filter(name=>name !== "NTES")] : ["Consensus", ...providers];
    add(slug,title,"Schedules",`<p>${description}</p>
    <div class="providerPanel">
        <div class="providerHeading"><strong>Provider</strong><small>${choices.length} options</small></div>
        <div class="providerPills" role="group" aria-label="Provider">
        ${choices.map((name,i)=>`<button data-provider="${name}" aria-pressed="${i===0}">${name}</button>`).join("")}
        </div>
        <div class="routeLine"><b>GET</b> <code id="docRoute">${path.replace(":provider",choices[0])}</code></div>
        <a id="tryProvider" class="docAction" href="/playground?endpoint=${slug}&amp;mode=${byNumber ? "request" : "combined"}&amp;provider=${choices[0]}&amp;trainNo=${byNumber ? "22824" : "12345"}">Try in Playground</a>
    </div>
    <h2>Path parameters</h2>
    <table><thead><tr><th>Name</th><th>Type</th><th>Required</th><th>Accepted values</th></tr></thead><tbody>
    <tr><td>provider</td><td>string</td><td>Yes</td><td>${choices.join(", ")} (case insensitive)</td></tr>
    <tr><td>trainNo</td><td>string</td><td>Yes</td><td>Five digits except 00000. Keep leading zeros.</td></tr>
    </tbody></table>${examples(path,true,slug === "train-by-number")}`, "GET");
}
add("status-codes","Status codes","Reference",`
<p>Check the HTTP status and the JSON success flag. Errors include a code and a message.</p>
<pre>${JSON.stringify(errorResponse(new ApiError("TRAIN_NOT_FOUND")),null,2)}</pre>
<table><tbody>${Object.entries({200:"Success",400:"Invalid train number or provider",404:"Record or route not found",405:"Only GET is supported",500:"Internal server error",502:"Upstream error",503:"Service unavailable or CAPTCHA required",504:"Provider timeout"}).map(([code,text])=>`<tr><th>${code}</th><td>${text}</td></tr>`).join("")}</tbody></table>`);

// Use the playground catalog so every planned operation has a matching page.
const $ = load(readFileSync(join(__dirname,"../frontend/playground/index.html"),"utf8"));
$("#endpoint optgroup option").each((_,option)=>{
    const slug = $(option).val();
    if (pages.has(slug)) return;
    const path = "/api/v1/" + slug;
    add(slug,$(option).text(),$(option).parent().attr("label"),`
    <p>This operation is planned. No handler is registered. The example shows how the server responds to a lookup today.</p>
    <h2>Parameters</h2><p>No parameters are defined yet.</p>${examples(path,false)}`, "Planned");
});

const groups = Map.groupBy(pages, ([,page])=>page.group);
function render(template,slug) {
    const page = pages.get(slug);
    const links = Array.from(groups,([group,items])=>`<section><small>${group}</small>
        ${items.map(([key,p])=>`<a href="/api-docs${key ? "/" + key : ""}"${slug===key ? ' aria-current="page"' : ""}>${p.title}${p.badge ? `<b class="${p.badge}">${p.badge}</b>` : ""}</a>`).join("")}</section>`).join("");
    return template.replace("<title>",`<title>${page.title} · `)
        .replace("<!-- sidebar -->",links)
        .replace("<!-- page -->",`<small>${page.group} / ${page.badge || "RailData"}</small><h1>${slug ? page.title : "API documentation"}</h1>${page.body}`);
}
module.exports = {pages,render,exampleData};
