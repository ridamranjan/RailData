"use strict";

const fetchData = require("../../../../../common/fetch");
const { ApiError } = require("../../../../../common/error");
const refine = require("./captcha");
const parse = require("./parse");

const base = "https://www.indianrail.gov.in/enquiry/";
const page = "SCHEDULE/TrainSchedule.html?locale=e";

module.exports = async function requestIndianRailways(trainNumber, {
    signal, timeoutMs = 120000, answerChallenge = refine
} = {}) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const cookies = new Map();

    async function get(path) {
        const headers = { referer: base + page };
        if (cookies.size) headers.cookie = [...cookies.values()].join("; ");
        const response = await fetchData(base + path, {
            headers, signal: deadline, timeoutMs, redirect: "error", responseType: "response"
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
            throw new ApiError("SERVICE_UNAVAILABLE");
        }
    }

    await (await get(page)).text();
    const config = (await (await get("CaptchaConfig")).text()).trim();
    if (!/^\d+$/.test(config)) throw new ApiError("SERVICE_UNAVAILABLE");
    const trains = await json("FetchTrainData");
    if (!Array.isArray(trains) || !trains.length) throw new ApiError("SERVICE_UNAVAILABLE");
    const trainNo = trains.find(value => typeof value === "string" && value.startsWith(trainNumber + " - "));
    if (!trainNo) throw new ApiError("TRAIN_NOT_FOUND");

    let inputCaptcha = "";
    if (config !== "0") {
        const image = await get("captchaDraw.png?" + Date.now());
        inputCaptcha = await answerChallenge(Buffer.from(await image.arrayBuffer()), { signal: deadline });
        if (!inputCaptcha) throw new ApiError("CAPTCHA_REQUIRED");
    }
    const params = new URLSearchParams({ inputCaptcha, trainNo, inputPage: "TRAIN_SCHEDULE", language: "en" });
    return parse(await json("CommonCaptcha?" + params), trainNumber);
};
