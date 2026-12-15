"use strict";

const { HttpError, InvalidJsonError } = require("./error");

// Reusable HTTP request function.
async function fetchData(url, options = {}) {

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
    const response = await fetch(url, {
        ...fetchOptions,
        signal: requestSignal
    });

    // Handle unsuccessful HTTP responses.
    if (!response.ok) {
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
