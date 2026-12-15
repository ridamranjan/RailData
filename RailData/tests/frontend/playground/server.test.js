"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const createServer = require("../../../src/server");
const { load } = require("cheerio");
const request = require("../../../src/api/v1/train-information/request");
const { available, matchesEndpoint } = require("../../../frontend/playground/app");
test("endpoint search matches partial words, spaces and hyphens", () => {
    assert.ok(matchesEndpoint("train-information","TRAIN inf"));
    assert.ok(matchesEndpoint("live-train-status","live-train"));
    assert.ok(!matchesEndpoint("train-information","live"));
});
const { readdirSync } = require("node:fs");
const { join } = require("node:path");

test("playground serves local assets and exposes registered providers only", async t => {
    const server = createServer({ databaseFile: ":memory:" });
    t.after(() => server.close());
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const get = path => fetch("http://127.0.0.1:" + server.address().port + path);
    const page = await get("/playground");
    assert.equal(page.status, 200);
    const $ = load(await page.text());
    assert.deepEqual($("#provider input[type=radio]").toArray().map(o => $(o).val()).sort(),
        [...request.providers].sort());
    assert.equal(new Set($("#provider [data-icon]").toArray().map(o=>$(o).attr("data-icon"))).size,request.providers.length);
    const endpoints = $("#endpoint option").toArray().map(o=>$(o).val());
    const folders = readdirSync(join(__dirname,"../../../src/api/v1"),{withFileTypes:true})
        .filter(entry=>entry.isDirectory()).map(entry=>entry.name);
    assert.deepEqual(endpoints.sort(),folders.sort());
    for (const name of endpoints) {
        assert.equal(available(name,"combined"),name==="train-information");
        assert.equal(available(name,"request"),name==="train-information");
        assert.equal(available(name,"database"),false);
    }
    assert.equal($("#endpoint").val(), "train-information");
    assert.equal($("#endpointType input[type=radio]:checked").val(), "combined");
    assert.equal($("#endpointType input[value=database]").is(":disabled"), true);
    assert.equal($("#compareTab").text(), "Comparison");
    for (const [path, type] of [
        ["/", "text/html"], ["/playground/", "text/html"],
        [$("script").attr("src"), "text/javascript"],
        [$("link").attr("href"), "text/css"], ["/playground/train.svg", "image/svg+xml"]
    ]) {
        const asset = await get(path);
        assert.equal(asset.status, 200);
        assert.equal(asset.headers.get("content-type").split(";")[0], type);
    }
    for (const path of ["/playground/unknown.js", "/src/server.js", "/database/train-information.sqlite"]) {
        assert.equal((await get(path)).status, 404);
    }
});
