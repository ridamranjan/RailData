"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

test("reference search restores a query, hides empty sections and resets on clear", () => {
    function section(...labels) {
        const pages = labels.map(textContent => ({ textContent, hidden: false }));
        return { hidden: false, pages, querySelectorAll: () => pages };
    }
    const trains = section("Train informationGET", "Live train statusGET");
    const stations = section("Station timetableGET");
    const links = {
        children: [trains, stations],
        clientHeight: 200,
        querySelector: () => ({ offsetTop: 100 }),
    };
    const findPage = {};
    const noMatches = { hidden: true };
    const nodes = { links, findPage, noMatches };
    runInNewContext(readFileSync(require.resolve("../../frontend/docs/app.js"), "utf8"), {
        document: { getElementById: id => nodes[id], querySelectorAll: () => [] },
        railSession: { saved: { search: "  LIVE-train  ", sidebar: 42 }, capture() {}, scroll() {} },
    });

    assert.equal(links.scrollTop, 42);
    assert.deepEqual(trains.pages.map(page => page.hidden), [true, false]);
    assert.equal(stations.hidden, true);
    assert.equal(noMatches.hidden, true);

    findPage.value = "nonexistent";
    findPage.oninput();
    assert.ok(links.children.every(group => group.hidden));
    assert.equal(noMatches.hidden, false);

    findPage.value = "";
    findPage.oninput();
    assert.ok(links.children.every(group => !group.hidden && group.pages.every(page => !page.hidden)));
    assert.equal(noMatches.hidden, true);
});
