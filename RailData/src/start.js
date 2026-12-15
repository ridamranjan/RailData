"use strict";

const net = require("node:net");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { createHash } = require("node:crypto");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

// A local control channel identifies this checkout without relying on a saved PID.
function channel(port) {
    const id = createHash("sha256").update(__dirname).digest("hex").slice(0, 24);
    const name = "raildata-" + id + "-" + port;
    if (process.platform === "win32") return "\\\\.\\pipe\\" + name;
    if (process.platform === "linux") return "\0" + name;
    return join(tmpdir(), name + ".sock");
}

async function releasePrevious(path) {
    const client = net.createConnection(path);
    client.setTimeout(5000, () => client.destroy(new Error("RailData restart timed out.")));
    try {
        await once(client, "connect");
        client.write("restart\n");
        let reply = "";
        for await (const chunk of client) reply += chunk;
        if (reply !== "closed\n") throw new Error("Unexpected RailData restart reply.");
    } finally {
        client.destroy();
    }
}

module.exports = async function start(server, port) {
    const path = channel(port);
    const listen = () => once(server.listen(port, "127.0.0.1"), "listening");
    try {
        await listen();
    } catch (error) {
        if (error.code !== "EADDRINUSE") throw error;
        try {
            await releasePrevious(path);
        } catch (cause) {
            if (["ENOENT", "ECONNREFUSED"].includes(cause.code)) throw error;
            throw cause;
        }
        await listen();
    }

    const control = net.createServer(client => {
        client.on("error", () => client.destroy());
        client.setTimeout(5000, () => client.destroy());
        client.once("data", command => {
            if (command.toString() !== "restart\n" || !server.listening) return client.destroy();
            const timer = setTimeout(() => server.closeAllConnections(), 2000);
            server.close(() => {
                clearTimeout(timer);
                client.end("closed\n");
            });
        });
    });
    server.once("close", () => control.close());
    try {
        // Windows can hold the old pipe briefly after the last client disconnects.
        for (let attempt = 0; ; attempt++) {
            try {
                await once(control.listen(path), "listening");
                break;
            } catch (error) {
                if (error.code !== "EADDRINUSE" || attempt >= 10) throw error;
                await delay(50);
            }
        }
    } catch (error) {
        server.close();
        throw error;
    }
};
