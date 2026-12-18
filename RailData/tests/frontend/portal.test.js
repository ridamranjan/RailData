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
