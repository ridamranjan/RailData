"use strict";

const fetchData = require("../../fetch");
const { ApiError, InvalidJsonError } = require("../../error");
const refine = require("./captcha");
const base = "https://www.indianrail.gov.in/enquiry/";

module.exports = async function enquiry(trainNumber, page, fields, {
    signal, timeoutMs = 120000, answerChallenge = refine
} = {}) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const cookies = new Map();

    async function get(path) {
        const headers = { referer: base + page };
        if (cookies.size) headers.cookie = [...cookies.values()].join("; ");
        const response = await fetchData(base + path, {
            headers, cache:"no-store", signal: deadline, timeoutMs, redirect: "error", responseType: "response"
        });
        for (const line of response.headers.getSetCookie()) {
            const pair = line.split(";")[0];
            cookies.set(pair.split("=")[0], pair);
        }
        return response;
    }

    async function json(path) {
        const response = await get(path);
        try {
            return await response.json();
        } catch {
            deadline.throwIfAborted();
            throw new InvalidJsonError();
        }
    }

    await (await get(page)).text();
    const config = (await (await get("CaptchaConfig")).text()).trim();
    if (!/^\d+$/.test(config)) {
        console.warn("[upstream] IndianRailways invalid enquiry configuration");
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    let trainNo;
    if (trainNumber !== null) {
        const trains = await json("FetchTrainData");
        if (!Array.isArray(trains) || !trains.length) {
            console.warn("[upstream] IndianRailways invalid train directory");
            throw new ApiError("SERVICE_UNAVAILABLE");
        }
        trainNo = trains.find(value => typeof value === "string" && value.startsWith(trainNumber + " - "));
        if (!trainNo) throw new ApiError("TRAIN_NOT_FOUND");
    }

    const params = await fields(json);
    let inputCaptcha = "";
    if (config !== "0") {
        const image = await get("captchaDraw.png?" + Date.now());
        const png = Buffer.from(await image.arrayBuffer());
        try {
            inputCaptcha = await answerChallenge(png, { signal: deadline });
        } catch (error) {
            if (!deadline.aborted) console.warn("[upstream] IndianRailways challenge handler failed");
            throw error;
        }
        if (!inputCaptcha) throw new ApiError("CAPTCHA_REQUIRED");
    }
    const result = await json("CommonCaptcha?" + new URLSearchParams({ inputCaptcha, ...(trainNo ? {trainNo} : {}), ...params, language: "en" }));
    // The official train selector already supplied a verified number and name.
    if (params.inputPage === "SEAT" && Array.isArray(result?.avlDayList) &&
        (result.trainName == null || String(result.trainName).trim() === "")) {
        result.trainName = trainNo.slice(trainNumber.length + 3).trim();
    }
    return result;
};
