"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { successResponse, errorResponse } = require("../../src/common/response");
const { ApiError, HttpError } = require("../../src/common/error");

test("success preserves endpoint data without merging it into the envelope", () => {
    const data = { status: "AVAILABLE", availableSeats: 0 };
    assert.deepEqual(successResponse(data), { success: true, status: 200, data });
    assert.deepEqual(successResponse([], 201), { success: true, status: 201, data: [] });
});

test("empty and falsy results retain a data field in JSON", () => {
    for (const data of [null, false, 0, ""]) {
        const body = JSON.parse(JSON.stringify(successResponse(data)));
        assert.deepEqual(body, { success: true, status: 200, data });
    }
    assert.deepEqual(successResponse(), { success: true, status: 200, data: null });
});

test("rejects invalid, unsuccessful and bodyless success statuses", () => {
    for (const status of [199, 204, 205, 300, 404, 500, 200.5, "200", null]) {
        assert.throws(() => successResponse({}, status), RangeError);
    }
});

test("application errors use the public error code and message", () => {
    assert.deepEqual(errorResponse(new ApiError("TRAIN_NOT_FOUND")), {
        success: false,
        status: 404,
        error: { code: "TRAIN_NOT_FOUND", message: "The train was not found." }
    });
});

test("upstream details and unexpected exception messages stay private", () => {
    const upstream = new HttpError(new Response(null, {
        status: 429, headers: { "Retry-After": "60" }
    }));
    assert.deepEqual(errorResponse(upstream), {
        success: false,
        status: 502,
        error: { code: "UPSTREAM_HTTP_ERROR", message: "The data provider returned an error." }
    });
    assert.deepEqual(errorResponse(new Error("private")), {
        success: false,
        status: 500,
        error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." }
    });
});
