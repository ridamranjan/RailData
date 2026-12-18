"use strict";

const { once } = require("node:events");
const createTemporaryDatabase = require("./database");
const createServer = require("../src/server");

module.exports = async function startTestServer(t, { temporaryDatabase = false } = {}) {
    let server;
    async function close() {
        if (server) await new Promise(resolve => server.close(resolve));
    }
    const databaseFile = temporaryDatabase ? createTemporaryDatabase(t, close) : ":memory:";
    if (!temporaryDatabase) t.after(close);

    server = createServer({ databaseFile });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = "http://127.0.0.1:" + server.address().port;
    // Capture the loopback client before tests replace fetch with provider mocks.
    return { server, databaseFile, origin, client: globalThis.fetch };
};
