"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { test } = require("node:test");
const { createRefiner } = require("../../src/common/provider/IndianRailways/captcha");

const png = Buffer.from("89504e470d0a1a0a", "hex");
const unavailable = { code: "SERVICE_UNAVAILABLE" };

function image(byte) {
    const data = Buffer.alloc(1048576, byte);
    png.copy(data);
    return data;
}

function handler(source) {
    return createRefiner(process.execPath, ["-e", source]);
}

test("transfers raw bytes through EOF and isolates concurrent handler replies", async () => {
    const refine = handler(`
        const hash = require("node:crypto").createHash("md5");
        process.stdin.on("data", chunk => hash.update(chunk));
        process.stdin.on("end", () => console.log("  " + hash.digest("hex")));
    `);
    const images = [image(0), image(255), image(128)];
    const answers = await Promise.all(images.map(data => refine(data)));
    assert.deepEqual(answers, images.map(data => createHash("md5").update(data).digest("hex")));
});

test("rejects invalid input even when the handler would accept it", async () => {
    const refine = handler('process.stdin.resume(); process.stdin.on("end", () => console.log("OK"))');
    for (const invalid of ["base64", Buffer.alloc(8), Buffer.concat([image(0), png])]) {
        await assert.rejects(refine(invalid), unavailable);
    }
});

test("rejects spawn failures, broken pipes, unsuccessful exits, and malformed stdout", async () => {
    const data = image(0);
    await assert.rejects(createRefiner(process.execPath + ".missing", [])(data), unavailable);
    await assert.rejects(handler("process.exit(0)")(data), unavailable);
    for (const result of [
        "process.exit(3)",
        "console.log('invalid answer')",
        "console.log('a'.repeat(1025)); setInterval(() => {}, 1000)",
    ]) {
        const refine = handler(`
            process.stdin.resume();
            process.stdin.on("end", () => { ${result} });
        `);
        await assert.rejects(refine(data), unavailable);
    }
});

test("propagates cancellation and timeout while cleaning up a hanging handler", async () => {
    const refine = handler("process.stdin.resume(); setInterval(() => {}, 1000)");
    const controller = new AbortController();
    const reason = new Error("request cancelled");
    const pending = refine(image(0), { signal: controller.signal });
    controller.abort(reason);
    await assert.rejects(pending, error => error === reason);
    await assert.rejects(refine(image(0), { signal: controller.signal }), error => error === reason);
    await assert.rejects(refine(image(0), { signal: AbortSignal.timeout(100) }), { name: "TimeoutError" });
});
