"use strict";

const { getDocumentProxy } = require("unpdf");
const fetchData = require("../../fetch");
const { ApiError } = require("../../error");

const report = "https://ircep.gov.in/IRPSM/JasperReportController?pamsRepSel=1&rName=PassAmen&rNumber=33&stnCodeRep=";

// Jasper places cells in drawing order. Match each value by its row and column.
function cell(page, label, left, right) {
    if (!label) return;
    const matches = page.filter(t=>Math.abs(t.y-label.y)<=2 && t.x>=left && t.x<=right);
    if (matches.length === 1) return matches[0].text;
}

function count(text) {
    if (/^\d+$/.test(text)) return Number(text);
}

function yesNo(text) {
    if (text === "Yes" || text === "Y") return true;
    if (text === "No" || text === "N") return false;
}

function parse(pages,code) {
    const first = pages[0] ?? [];
    const label = first.find(t=>t.text === "Station Code");
    if (cell(first,label,117,150) !== code) throw new ApiError("SERVICE_UNAVAILABLE");
    const result = {};
    const flags = [
        ["Food Plaza","foodPlazaAvailable",700,730],
        ["Electronic Train Indication","electronicTrainDisplayAvailable",755,780]
    ];
    for (const [name,key,left,right] of flags) {
        const title = first.find(t=>t.text === name && t.x > 600);
        result[key] = yesNo(cell(first,title,left,right));
    }
    // These overlapping fields can fill gaps for stations without a Rail Drishti summary.
    for (const [label,key] of [["FOB","footOverBridgeCount"],["Subway","subwayCount"],
        ["Enquiry Office","enquiryOfficeCount"],["Booking Windows","bookingWindowCount"]]) {
        const title = first.find(t=>t.text === label && Math.abs(t.x-207)<5);
        const value = count(cell(first,title,298,330));
        if (value != null) result[key] = value;
    }
    const chair = yesNo(cell(first,first.find(t=>t.text==="Wheel Chairs"),298,330));
    if (chair != null) result.wheelchairAvailable = chair;
    const atm = count(cell(first,first.find(t=>t.text==="ATMs"),700,730));
    if (atm != null) result.atmCount = atm;
    const daily = count(cell(first,first.find(t=>t.text==="(a) Per Day"),520,565));
    if (daily != null) result.dailyPassengerCount = daily;
    const category = cell(first,first.find(t=>t.text==="Station Category"),117,150);
    if (/^(NSG|SG|HG)[1-6]$/.test(category)) result.stationCategory = category;
    const fans = [], lifts = [];
    for (const page of pages) {
        const parking = page.find(t=>t.text.startsWith("Parking/circulatory area"));
        if (parking) result.parkingAvailable = yesNo(cell(page,parking,215,240));
        const water = page.find(t=>t.text === "TAP/HP");
        const actual = page.find(t=>t.text === "Actual" && t.y > water?.y);
        if (actual) result.waterFacilityCount = count(cell(page,actual,water.x-5,water.x+22));

        const fan = page.find(t=>t.text === "Fans Nos.");
        const lift = page.find(t=>t.text === "Lift Nos.");
        for (const row of page.filter(t=>t.x >= 55 && t.x <= 80 && /^(BG|MG|NG)$/.test(t.text))) {
            fans.push(fan && count(cell(page,row,fan.x-14,fan.x+3)));
            lifts.push(lift && count(cell(page,row,lift.x-14,lift.x+3)));
        }
    }
    // A missing cell must not turn an incomplete platform total into a zero.
    for (const [key,values] of [["fanCount",fans],["liftCount",lifts]]) {
        if (values.length && values.every(Number.isSafeInteger)) result[key] = values.reduce((a,b)=>a+b,0);
    }
    return result;
}

async function amenities(code,{signal,timeoutMs=15000}={}) {
    const response = await fetchData(report+code,{signal,timeoutMs,redirect:"error",responseType:"response"});
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > 2000000 || Buffer.from(bytes.subarray(0,5)).toString() !== "%PDF-") {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    const pdf = await getDocumentProxy(bytes,{isEvalSupported:false});
    try {
        if (pdf.numPages > 20) throw new ApiError("SERVICE_UNAVAILABLE");
        const pages = [];
        for (let i=1;i<=pdf.numPages;i++) {
            signal?.throwIfAborted();
            const page = await pdf.getPage(i);
            const viewport = page.getViewport({scale:1});
            const {items} = await page.getTextContent();
            pages.push(items.filter(item=>item.str?.trim()).map(({str,transform})=>{
                const [x,y] = viewport.convertToViewportPoint(transform[4],transform[5]);
                return {text:str.trim(),x,y};
            }));
        }
        return parse(pages,code);
    } finally { await pdf.loadingTask.destroy(); }
}

module.exports = amenities;
module.exports.parse = parse;
