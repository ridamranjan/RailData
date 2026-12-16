"use strict";

const { extractText } = require("unpdf");
const fetchData = require("../../fetch");

const eastern = "https://older.indianrailways.gov.in/cris/uploads/files/1397642100012-PRS%20OFFICE.pdf";
const eastCoast = "https://oldeastcoastrail.indianrailways.gov.in/uploads/files/1626842416935-BBS%20STN%20PDF_2.pdf";
// Only station rows from the Asansol division list, excluding post offices and city counters.
const stations = new Set("ASN RNG DGR UDL SURI BRR CRJ JMT JSME MDP BDME GRD PAN DUMKA SSNR".split(" "));

function parse(code,text) {
    const body = text.replace(/\s+/g," ");
    if (code === "BBS") {
        return /Station at a Glance \(BHUBANESWAR\)/i.test(body) && /Booking Counter \(PRS\) [1-9]\d*\b/i.test(body);
    }
    if (!stations.has(code) || !body.includes("OFFICES OVER ASANSOL DIVISION")) return false;
    return new RegExp("\\d+\\. "+code+" \\([^()]+ Station\\) [1-9]\\d*\\b").test(body);
}

async function reservations(code,{signal,timeoutMs=12000}={}) {
    if (code !== "BBS" && !stations.has(code)) return;
    const bytes = new Uint8Array(await fetchData(code === "BBS" ? eastCoast : eastern,
        {signal,timeoutMs,redirect:"error",responseType:"arrayBuffer"}));
    if (bytes.length > 8000000 || Buffer.from(bytes.subarray(0,5)).toString() !== "%PDF-") return;
    const {text} = await extractText(bytes,{mergePages:true});
    if (parse(code,text)) return {passengerReservationWindowAvailable:true};
}

module.exports = reservations;
module.exports.parse = parse;
