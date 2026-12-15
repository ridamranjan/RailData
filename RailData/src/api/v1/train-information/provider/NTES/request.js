"use strict";

const fetchData = require("../../../../../common/fetch");
const { ApiError } = require("../../../../../common/error");
const parseSchedule = require("./parse");

const base = "https://enquiry.indianrail.gov.in/mntes/";

module.exports = async function requestNTES(trainNumber, { signal, timeoutMs = 15000 } = {}) {
    // One isolated form session per lookup. Never persist cookies or form tokens.
    const cookies = new Map();
    const deadline = AbortSignal.timeout(timeoutMs);
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;

    async function send(path, body) {
        const headers = { referer: base };
        if (cookies.size) headers.cookie = [...cookies.values()].join("; ");
        const response = await fetchData(base + path, {
            method: body ? "POST" : "GET",
            body, headers, timeoutMs, signal: requestSignal,
            redirect: "error", responseType: "response"
        });
        for (const cookie of response.headers.getSetCookie()) {
            const pair = cookie.split(";")[0];
            cookies.set(pair.split("=")[0], pair);
        }
        return response.text();
    }

    await send("");
    const tokenText = await send("GetCSRFToken?t=" + Date.now());
    let token;
    try {
        token = JSON.parse(tokenText);
    } catch {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    if (!Array.isArray(token) || token.length < 2 ||
        !token.slice(0, 2).every(value => typeof value === "string" && value.length)) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }

    const query = new URLSearchParams({
        opt: "TrainServiceSchedule", subOpt: "show", trainNo: trainNumber
    });
    const form = new URLSearchParams({ trainNo: trainNumber });
    form.append(token[0], token[1]);
    const html = await send("q?" + query, form);
    return parseSchedule(html, trainNumber);
};
