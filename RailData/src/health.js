"use strict";

const {pages}=require("./docs");
const trains=require("./api/v1/train-information/request").providers;
const stations=require("./api/v1/station-timetable/request").providers;
const pnrProviders=require("./api/v1/pnr-status/request").providers;

const samples={
    "reservation-chart":"/12345/HWH?class=3A",
    "live-train-map":"",
    "coach-layout":"/SL-72?seat=7",
    "average-train-delay":"/12345",
    "station-routes":"/HWH/BHP?via=BWN",
    "trains-between-stations":"/HWH/GHY?via=NJP",
    "fog-affected-trains":"",
    "cancelled-trains":"",
    "station-location-on-map":"/ASN",
    "seat-availability":"/12345/HWH/GHY?class=3A&quota=GN",
    "train-fare":"/12345/HWH/GHY?class=3A&quota=GN",
    "live-station":"/ASN",
    "station-by-code":"/ASN",
    "stations-by-name":"/surat?count=1",
    "station-autocomplete":"/ST?count=1",
    "station-amenities":"/request/RailDrishti/ASN",
    "train-by-number":"/22824",
    "trains-by-category":"/rajdhani?count=1",
    "trains-by-name":"/bbs?count=1",
    "train-autocomplete":"/12345?count=1"
};

function catalog(now=Date.now()) {
    const dateAgo=days=>new Date(now+19800000-days*86400000).toISOString().slice(0,10);
    const checks=[],planned=[];
    for (const [slug,page] of pages) {
        if (page.badge==="Planned") planned.push(page.title);
        if (slug==="pnr-status") {
            for (const provider of [...pnrProviders,"Sequential","Consensus"]) {
                checks.push({slug,title:page.title,type:provider,path:"/api/v1/pnr-status/request/"+provider,
                    method:"POST",body:{pnr:"1234567890"}});
            }
            continue;
        }
        if (page.badge!=="GET") continue;
        const add=(type,suffix,daysAgo)=>{
            const path="/api/v1/"+slug+suffix+(daysAgo?"?date="+dateAgo(daysAgo):"");
            checks.push({slug,title:page.title,type,path,daysAgo});
        };
        // Use recent runs of daily 12345 so checks also work before today's departure.
        if (slug==="train-history") {
            add("Default","/12345",3);
        } else if (slug==="coach-layout") {
            add("Seat map",samples[slug]);
            for (const name of require("./api/v1/coach-layout/live").providers)
                add("Live · "+name,"/request/"+name+(name==="NTES"?"/12345":"/12010"),name==="NTES"?1:undefined);
        } else if (slug==="live-train-status") {
            for (const provider of [...require("./api/v1/live-train-status/request").providers,"Sequential"])
                add(provider,"/request/"+provider+"/12345",provider==="RailYatri"?1:undefined);
        } else if (slug==="train-fare" || slug==="seat-availability") {
            for (const provider of ["IndianRailways","ConfirmTKT","ixigo"])
                add("Live · "+provider,"/request/"+provider+samples[slug]);
        } else if (Object.hasOwn(samples,slug)) add("Default",samples[slug]);
        else {
            const board=slug==="station-timetable";
            if (!board) add("Saved Consensus","/database/Consensus/12345");
            const providers=board?stations:trains;
            for (const name of [...providers,board?"Sequential":"Seqential","Consensus"]) {
                add(providers.includes(name)?"Live · "+name:name,"/request/"+name+(board?"/ST":"/12345"));
            }
        }
    }
    return {checks,planned};
}
module.exports=catalog;
