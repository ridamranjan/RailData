"use strict";

const { randomUUID } = require("node:crypto");
const fetchData = require("../../fetch");
const { ApiError, HttpError } = require("../../error");

const root = "https://raildrishti.indianrailways.gov.in/raildrishti/";
const page = root + "raildrishtiv3/";
const keys = {
    stationCategory:"stationCategory", platforms:"platforms", passDay:"dailyPassengerCount",
    fob:"footOverBridgeCount", subway:"subwayCount", atmNos:"atmCount", toilets:"toiletCount",
    rR:"retiringRoomCount", wRSeats:"waitingRoomSeatCount", seating:"seatingCapacity",
    escalator:"escalatorCount", eOff:"enquiryOfficeCount", bookWinNos:"bookingWindowCount"
};

// Read only the flat amenity object. Never execute the DWR callback script.
function parse(text, code) {
    const reply = text.match(/handleCallback\(["']1["'],\s*["']\d+["'],\s*\{([\s\S]*?)\}\);/);
    if (!reply || reply[1].match(/,stncode:"([A-Z0-9]+)",stnname:/)?.[1] !== code) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    const summary = reply[1].match(/\bammenSummary:(null|\{[^{}]*\})/);
    if (!summary) throw new ApiError("SERVICE_UNAVAILABLE");
    if (summary[1] === "null") throw new ApiError("STATION_NOT_FOUND");
    let raw;
    try {
        raw = JSON.parse(summary[1].replace(/([{,])\s*(\w+):/g,'$1"$2":'));
    } catch {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    const result = {};
    for (const [key,field] of Object.entries(keys)) result[field] = raw[key];
    result.wheelchairAvailable = raw.wChairAvail === "Y" ? true : raw.wChairAvail === "N" ? false : null;
    return result;
}

async function batch(codes, {signal,timeoutMs = 15000} = {}) {
    const deadline = AbortSignal.timeout(timeoutMs);
    const cookies = new Map();
    async function send(url, body) {
        const headers = {referer:page};
        if (body) headers["content-type"] = "text/plain";
        if (cookies.size) headers.cookie = [...cookies].map(pair=>pair.join("=")).join("; ");
        const response = await fetchData(url, {
            method:body ? "POST" : "GET", headers, body, redirect:"error", responseType:"response",
            signal:signal ? AbortSignal.any([deadline,signal]) : deadline, timeoutMs
        });
        for (const line of response.headers.getSetCookie()) {
            const pair = line.split(";")[0];
            const i = pair.indexOf("=");
            if (i > 0) cookies.set(pair.slice(0,i),pair.slice(i+1));
        }
        return response.text();
    }
    function call(script, method, batch, session, params = []) {
        const body = ["callCount="+(params.length || 1),
            ...(params.length ? params : [null]).flatMap((code,i)=>{
                const args = ["scriptName="+script,"methodName="+method,"id="+i];
                if (code) args.push("param0=string:"+code,"param1=string:");
                return args.map(arg=>"c"+i+"-"+arg);
            }),"batchId="+batch,"instanceId=0","page="+encodeURIComponent(new URL(page).pathname),
            "scriptSessionId="+session,""].join("\n");
        return send(root+"dwr/call/plaincall/"+script+"."+method+".dwr",body);
    }
    try {
        await send(page);
        const init = await call("__System","generateId",0,"");
        const id = init.match(/handleCallback\(["']0["'],\s*["']0["'],\s*["']([^\s;"']+)["']/)?.[1];
        if (!id) throw new ApiError("SERVICE_UNAVAILABLE");
        cookies.set("DWRSESSIONID",id);
        const session = id+"/"+randomUUID().slice(0,8);
        const text = await call("master","getStationDetailsForMap",1,session,codes);
        const replies = new Map();
        for (const match of text.matchAll(/handleCallback\(["']1["'],\s*["'](\d+)["'],\s*\{[\s\S]*?\}\);/g)) {
            replies.set(Number(match[1]),match[0]);
        }
        if (!replies.size) throw new ApiError("SERVICE_UNAVAILABLE");
        return codes.map((code,i)=>{
            try { return {code,data:parse(replies.get(i) ?? "",code)}; }
            catch (error) { return {code,error}; }
        });
    } catch (error) {
        if (error instanceof HttpError && error.status === 429) throw new ApiError("RATE_LIMITED");
        throw error;
    }
};

module.exports = async function amenities(code,options) {
    const [result] = await batch([code],options);
    if (result.error) throw result.error;
    return result.data;
};
module.exports.batch = batch;
