"use strict";

const fetchData = require("../../fetch");
const { ApiError } = require("../../error");


const base = "https://enquiry.indianrail.gov.in/mntes/";

module.exports = async function formRequest(query, fields, { signal, timeoutMs = 15000, session } = {}) {
    // Weekly workers own separate in-memory cookies. Every submission gets a fresh token.
    const cookies = session ?? new Map();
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

    if (!cookies.size) await send("");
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

    const form = new URLSearchParams(fields);
    form.append(token[0],token[1]);
    return send((["fullR","FindRunningInstance"].includes(query.subOpt) ? "tr?" : "q?") + new URLSearchParams(query), form);
};
