"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fetchData = require("../../src/common/fetch");
const { ApiError, HttpError, InvalidJsonError, formatError } = require("../../src/common/error");

test("application errors expose only predefined messages and statuses", () => {
    const cases = {
        400: ["BAD_REQUEST", "MISSING_PARAMETER", "INVALID_TRAIN_NUMBER",
            "INVALID_STATION_CODE", "INVALID_PNR", "INVALID_DATE"],
        401: ["UNAUTHORIZED"], 403: ["FORBIDDEN"],
        404: ["NOT_FOUND", "TRAIN_NOT_FOUND", "STATION_NOT_FOUND"],
        405: ["METHOD_NOT_ALLOWED"], 409: ["CONFLICT"], 413: ["PAYLOAD_TOO_LARGE"],
        415: ["UNSUPPORTED_MEDIA_TYPE"], 422: ["VALIDATION_ERROR"],
        429: ["RATE_LIMITED"], 503: ["SERVICE_UNAVAILABLE"]
    };
    for (const [status, codes] of Object.entries(cases)) {
        for (const code of codes) {
            const error = new ApiError(code, { cause: new Error("private") });
            assert.equal(error.status, Number(status));
            const message = error.message;
            error.message = "private";
            assert.deepEqual(formatError(error), { code, status: Number(status), message });
        }
    }
    assert.throws(() => new ApiError("UNKNOWN"), TypeError);
});

test("handles fetch cancellations, timeouts and network failures separately", () => {
    const failure = code => new TypeError("fetch failed", { cause: { code } });
    assert.equal(formatError(AbortSignal.abort().reason).code, "REQUEST_ABORTED");
    for (const code of ["ETIMEDOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_CONNECT_TIMEOUT"]) {
        assert.equal(formatError(failure(code)).status, 504);
    }
    for (const code of ["ENOTFOUND", "ECONNREFUSED", "ECONNRESET", "UND_ERR_SOCKET"]) {
        assert.equal(formatError(failure(code)).code, "UPSTREAM_NETWORK_ERROR");
    }
    assert.equal(formatError(failure("ERR_INVALID_URL")).status, 500);
});

test("keeps provider status and retry metadata internal", () => {
    assert.equal(fetchData.HttpError, HttpError);
    const error = new HttpError(new Response(null, {
        status: 429, headers: { "Retry-After": "60" }
    }));
    assert.equal(error.status, 429);
    assert.equal(error.retryAfter, "60");
    assert.deepEqual(formatError(error), {
        status: 502,
        code: "UPSTREAM_HTTP_ERROR",
        message: "The data provider returned an error."
    });
});

test("distinguishes upstream JSON failures from local syntax errors", async () => {
    await assert.rejects(fetchData("data:application/json,invalid"), InvalidJsonError);
    const error = new InvalidJsonError();
    assert.ok(error instanceof SyntaxError);
    assert.equal(formatError(error).code, "INVALID_UPSTREAM_JSON");
    assert.equal(formatError(new SyntaxError()).status, 500);
});

test("formats timeouts and hides unexpected error details", () => {
    assert.equal(formatError(new DOMException("private", "TimeoutError")).status, 504);
    for (const error of [null, undefined, "private", new Error("private")]) {
        assert.deepEqual(formatError(error), {
            status: 500,
            code: "INTERNAL_ERROR",
            message: "An unexpected error occurred."
        });
    }
});
