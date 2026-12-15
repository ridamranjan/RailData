"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const start = require("../src/start");

function instance(t, name) {
    const server = createServer((req, res) => res.end(name));
    t.after(() => {
        if (server.listening) server.close();
    });
    return server;
}

test("restart hands the port to the new instance of RailData", async t => {
    const first = instance(t, "old");
    const second = instance(t, "new");
    const probe = instance(t, "probe");
    await once(probe.listen(0, "127.0.0.1"), "listening");
    const { port } = probe.address();
    await new Promise(resolve => probe.close(resolve));
    await start(first, port);
    await start(second, port);
    assert.equal(first.listening, false);
    const response = await fetch("http://127.0.0.1:" + port);
    assert.equal(await response.text(), "new");
});

test("unrelated listeners are left running", async t => {
    const other = instance(t, "other");
    await once(other.listen(0, "127.0.0.1"), "listening");
    const { port } = other.address();
    await assert.rejects(start(instance(t, "new"), port), { code: "EADDRINUSE" });
    const response = await fetch("http://127.0.0.1:" + port);
    assert.equal(await response.text(), "other");
});
