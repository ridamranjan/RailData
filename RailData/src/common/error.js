"use strict";

// Only these fixed messages may be returned for application errors.
const definitions = new Map([
    ["CHART_NOT_PREPARED", [422, "IRCTC has not prepared the requested reservation chart yet."]],
    ["CAPTCHA_REQUIRED", [503, "The provider requires a CAPTCHA answer."]],
    ["CAPTCHA_REJECTED", [502, "The provider rejected the CAPTCHA answer."]],
    ["BAD_REQUEST", [400, "The request is malformed."]],
    ["MISSING_PARAMETER", [400, "A required parameter is missing."]],
    ["INVALID_TRAIN_NUMBER", [400, "The train number is invalid."]],
    ["INVALID_STATION_CODE", [400, "The station code is invalid."]],
    ["INVALID_PNR", [400, "The PNR is invalid."]],
    ["PNR_EMPTY_RESPONSE", [503, "MakeMyTrip returned no booking details or explanation."]],
    ["INVALID_DATE", [400, "The journey date is invalid."]],
    ["UNAUTHORIZED", [401, "Authentication is required."]],
    ["FORBIDDEN", [403, "Access is denied."]],
    ["NOT_FOUND", [404, "The requested resource was not found."]],
    ["INVALID_SEAT_CALENDAR", [502, "Indian Railways returned an incomplete or invalid availability calendar."]],
    ["SEAT_TRAIN_MISMATCH", [502, "Indian Railways returned availability for a different train."]],
    ["AVAILABILITY_UNAVAILABLE", [422, "Availability could not be retrieved for this journey, class and quota."]],
    ["FARE_UNAVAILABLE", [422, "No fare is available for this train, route, date, class and quota."]],
    ["TRAIN_NOT_FOUND", [404, "The train was not found."]],
    ["STATION_LOCATION_UNAVAILABLE", [404, "Verified coordinates are unavailable for this station."]],
    ["STATION_NOT_FOUND", [404, "The station was not found."]],
    ["METHOD_NOT_ALLOWED", [405, "This HTTP method is not supported."]],
    ["CONFLICT", [409, "The request conflicts with the current resource state."]],
    ["PAYLOAD_TOO_LARGE", [413, "The request body is too large."]],
    ["UNSUPPORTED_MEDIA_TYPE", [415, "The request content type is unsupported."]],
    ["VALIDATION_ERROR", [422, "The request failed validation."]],
    ["RATE_LIMITED", [429, "Too many requests. Try again later."]],
    ["SERVICE_UNAVAILABLE", [503, "The service is temporarily unavailable."]]
]);

class ApiError extends Error {
    constructor(code, options) {
        const definition = definitions.get(code);
        if (!definition) throw new TypeError("Unknown API error code");
        const [status, message] = definition;
        super(message, options);
        this.name = "ApiError";
        this.code = code;
        this.status = status;
    }
}

const timeoutCodes = new Set([
    "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"
]);
const networkCodes = new Set([
    "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH",
    "ENETUNREACH", "EPIPE", "UND_ERR_SOCKET"
]);

class HttpError extends Error {
    constructor(response) {
        super(`Upstream request failed (HTTP ${response.status})`);
        this.name = "HttpError";
        this.status = response.status;
        this.retryAfter = response.headers.get("retry-after");
    }
}

class InvalidJsonError extends SyntaxError {
    constructor() {
        super("Upstream response contains invalid JSON");
        this.name = "InvalidJsonError";
    }
}

// Keep raw provider messages, headers and stack traces out of API responses.
function formatError(error) {
    if (error instanceof ApiError && definitions.has(error.code)) {
        const [status, message] = definitions.get(error.code);
        return { status, code: error.code, message };
    }

    if (error instanceof HttpError) {
        return {
            status: 502,
            code: "UPSTREAM_HTTP_ERROR",
            message: "The data provider returned an error."
        };
    }

    if (error instanceof InvalidJsonError) {
        return {
            status: 502,
            code: "INVALID_UPSTREAM_JSON",
            message: "The data provider returned invalid JSON."
        };
    }

    if (error?.name === "AbortError") {
        // 499 is a nonstandard status for recording client cancellations.
        return { status: 499, code: "REQUEST_ABORTED", message: "The request was cancelled." };
    }

    // Node fetch wraps transport errors in a TypeError with a cause.
    const transportCode = error instanceof TypeError ? error.cause?.code : undefined;
    if (error?.name === "TimeoutError" || timeoutCodes.has(transportCode)) {
        return {
            status: 504,
            code: "UPSTREAM_TIMEOUT",
            message: "The data provider timed out."
        };
    }

    if (networkCodes.has(transportCode)) {
        return {
            status: 502,
            code: "UPSTREAM_NETWORK_ERROR",
            message: "Communication with the data provider failed."
        };
    }

    return {
        status: 500,
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred."
    };
}

module.exports = { ApiError, HttpError, InvalidJsonError, formatError };
