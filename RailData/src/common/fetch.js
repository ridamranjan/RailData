"use strict";

const { ApiError, HttpError, InvalidJsonError } = require("./error");
const ntesEnabled = require("./ntes-enabled");

const diagnosedProviders = new Map([
    ["tickets.paytm.com", "PaytmTickets"],
    ["www.indianrail.gov.in", "IndianRailways"],
    ["enquiry.indianrail.gov.in", "NTES"],
]);
const lastReport = new Map();

function logProviderFailure(url, failure) {
    const hostname = URL.parse(url instanceof Request ? url.url : url)?.hostname;
    const provider = diagnosedProviders.get(hostname);
    if (!provider) return;
    const key = provider + " " + failure;
    const now = Date.now();
    if (now - (lastReport.get(key) ?? 0) < 30000) return;
    lastReport.set(key, now);
    console.warn("[upstream]", provider, failure);
}

// Reusable HTTP request function.
async function fetchData(url, options = {}) {
    if (!ntesEnabled && URL.parse(url instanceof Request ? url.url : url)?.hostname === "enquiry.indianrail.gov.in") {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }

    // Extract custom options.
    const {
        timeoutMs = 15000,
        responseType = "auto",
        signal = url instanceof Request ? url.signal : null, ...fetchOptions} = options;

    // Validate timeout.
    if (
        !Number.isInteger(timeoutMs) ||
        timeoutMs < 1 ||
        timeoutMs > 2147483647
    ) {
        throw new RangeError("Invalid timeoutMs");
    }

    // Validate response type.
    const validTypes = [
        "auto",
        "json",
        "text",
        "arrayBuffer",
        "response"
    ];

    if (!validTypes.includes(responseType)) {
        throw new TypeError("Invalid responseType");
    }

    // Create timeout signal.
    const timeoutSignal = AbortSignal.timeout(timeoutMs);

    // Combine timeout with external cancellation.
    let requestSignal = timeoutSignal;

    if (signal) {
        requestSignal = AbortSignal.any([
            signal,
            timeoutSignal
        ]);
    }

    // Send HTTP request.
    let response;
    try {
        response = await fetch(url, {
            ...fetchOptions,
            signal: requestSignal
        });
    } catch (error) {
        if (!signal?.aborted) {
            const code = error?.cause?.code;
            const failure = typeof code === "string" && /^(?:E|UND_ERR_)[A-Z0-9_]+$/.test(code)
                ? code
                : timeoutSignal.aborted ? "timeout" : "request failed";
            logProviderFailure(url, failure);
        }
        throw error;
    }

    // Handle unsuccessful HTTP responses.
    if (!response.ok) {
        logProviderFailure(url, "HTTP " + response.status);
        await response.body?.cancel().catch(() => {});
        throw new HttpError(response);
    }

    // Return the original response if requested.
    if (responseType === "response") {
        return response;
    }

    // Handle empty responses.
    if (response.body === null) {
        return null;
    }

    // Handle binary files.
    if (responseType === "arrayBuffer") {
        return response.arrayBuffer();
    }

    // Identify the response content type.
    const contentType = response.headers
        .get("content-type") || "";

    const mediaType = contentType
        .split(";")[0]
        .trim()
        .toLowerCase();

    // Automatically determine whether it is JSON.
    let shouldParseJson = responseType === "json";

    if (responseType === "auto") {
        shouldParseJson =
            mediaType.endsWith("/json") ||
            mediaType.endsWith("+json");
    }

    // Read the response body.
    const body = await response.text();

    // Return plain text or HTML.
    if (!shouldParseJson) {
        return body;
    }

    // Parse JSON safely.
    try {
        return JSON.parse(body);
    } catch {
        throw new InvalidJsonError();
    }
}

// Export the function and error class.
module.exports = fetchData;
module.exports.HttpError = HttpError;
