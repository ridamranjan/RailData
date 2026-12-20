"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("cheerio");
const startTestServer = require("../../test-support/server");
const { modes } = require("../../src/server/registry");

test("portal pages are linked, served and share navigation", async t => {
    const { client, origin } = await startTestServer(t);
    const home = load(await (await client(origin + "/")).text());
    assert.equal(home(".home .feature").length, 6);
    for (const slug of [
        "home",
        "rail-atlas",
        "about",
        "api-collection",
        "api-keys",
        "blog",
        "contact",
        "dashboard",
        "disclaimer",
        "faq",
        "pricing",
        "privacy",
        "quickstart",
        "quota-activation-guide",
        "report-a-bug",
        "terms",
    ]) {
        const path = "/" + slug;
        assert.ok(home('footer a[href="' + path + '"]').length, path);
        const response = await client(origin + path);
        assert.equal(response.status, 200, path);
        const $ = load(await response.text());
        assert.equal($("nav [aria-current=page]").attr("href"), path);
        assert.ok($("main h1").text().trim(), path);
        assert.equal($("#finder a[href^='/api-docs/']").length, Object.keys(modes).length);
    }
});

test("catalog links use registered modes and valid documentation pages", async t => {
    const { client, origin } = await startTestServer(t);
    const $ = load(await (await client(origin + "/api-collection")).text());
    const cards = $("#catalogGrid section");
    assert.equal(cards.length, Object.keys(modes).length);
    for (const card of cards) {
        const links = $(card).find("a");
        const params = new URL(links.last().attr("href"), origin).searchParams;
        const slug = params.get("endpoint");
        assert.ok(modes[slug].includes(params.get("mode")), slug);
        assert.equal(links.first().attr("href"), "/api-docs/" + slug);
        const response = await client(origin + links.first().attr("href"));
        assert.equal(response.status, 200, slug);
        await response.text();
    }
});

test("workspace controls and section navigation occupy separate rows", async t => {
    const { client, origin } = await startTestServer(t);
    const $ = load(await (await client(origin + "/")).text());
    const controls = $("header > nav");
    assert.equal(controls.find("#findTool").length, 1);
    assert.deepEqual(
        controls
            .find("a")
            .toArray()
            .map(link => $(link).attr("href")),
        ["/", "/dashboard"],
    );
    assert.equal(controls.children().last().attr("id"), "themeButton");
    assert.deepEqual(
        $("#navigation > a")
            .toArray()
            .map(link => $(link).attr("href")),
        [
            "/rail-atlas",
            "/api-collection",
            "/playground",
            "/playground#code-examples",
            "/api-docs",
            "/logs",
            "/health",
        ],
    );
    assert.equal($("#navigation #directory summary").text(), "More");
    assert.equal($('script[src="/theme.js"]').length, 1);
    assert.equal($('link[href="/theme.css"]').length, 1);
});

test("Rail Atlas keeps journey selection and route controls within the fullscreen workspace", async t => {
    const { client, origin } = await startTestServer(t);
    const response = await client(origin + "/rail-atlas");
    const $ = load(await response.text());
    const workspace = $("#atlasWorkspace");
    for (const id of [
        "indiaMap",
        "fullMap",
        "toggleJourneys",
        "atlasQuery",
        "railList",
        "fitJourney",
        "indiaView",
        "sweep",
        "reloadAtlas",
        "zoomIn",
        "zoomOut",
        "atlasLayers",
        "atlasFilters",
    ]) {
        assert.equal(workspace.find("#" + id).length, 1, id);
    }
    assert.equal(workspace.find("#fullMap").attr("aria-pressed"), "false");
    assert.match(response.headers.get("Content-Security-Policy"), /img-src 'self' data:;/);
    for (const id of ["railLinesLayer", "stationLabelsLayer"]) {
        assert.equal(workspace.find("#layerOptions #" + id + "[type=checkbox]").length, 1);
    }
    assert.equal(workspace.find("#filterOptions #atlasCategories[role=group]").length, 1);
    for (const [id, input] of [
        ["atlasLayers", "liveLayer"],
        ["atlasFilters", "mappedOnly"],
    ]) {
        const button = workspace.find("#" + id);
        assert.equal(button.attr("aria-expanded"), "false");
        const panel = workspace.find("#" + button.attr("aria-controls"));
        assert.equal(panel.is("[hidden]"), true);
        assert.equal(panel.find("#" + input + "[type=checkbox]").length, 1);
    }
    const target = workspace.find("#toggleJourneys").attr("aria-controls");
    assert.equal(workspace.find("#" + target + " #railList").length, 1);
});
