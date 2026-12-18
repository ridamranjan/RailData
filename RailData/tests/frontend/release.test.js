"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("cheerio");
const startTestServer = require("../../test-support/server");

test("public pages serve their local scripts and styles with the expected content types", async t => {
    const { client, origin } = await startTestServer(t);
    const assets = new Map();
    for (const path of ["/rail-atlas", "/playground", "/api-docs", "/health", "/logs"]) {
        const response = await client(origin + path);
        assert.equal(response.status, 200, path);
        const $ = load(await response.text());
        assert.equal($('nav a[aria-current="page"]').attr("href"), path);
        for (const script of $("script[src]")) assets.set($(script).attr("src"), "text/javascript");
        for (const link of $('link[rel="stylesheet"]')) assets.set($(link).attr("href"), "text/css");
    }
    for (const [path, type] of assets) {
        const url = new URL(path, origin);
        assert.equal(url.origin, origin);
        const response = await client(url);
        assert.equal(response.status, 200, path);
        assert.equal(response.headers.get("content-type").split(";")[0], type, path);
        assert.ok((await response.text()).trim(), path);
    }
});

test("the quick-start coach layout works with an empty database", async t => {
    const { client, origin } = await startTestServer(t);
    const response = await client(origin + "/api/v1/coach-layout/SL-72?seat=7");
    assert.equal(response.status, 200);
    const { success, data } = await response.json();
    assert.equal(success, true);
    assert.equal(data.capacity, 72);
    assert.equal(data.selectedSeat.number, 7);
});
