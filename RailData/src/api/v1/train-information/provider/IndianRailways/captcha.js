"use strict";

const { spawn } = require("node:child_process");
const { mkdir, open, rm } = require("node:fs/promises");
const { resolve, join } = require("node:path");
const { ApiError } = require("../../../../../common/error");

const script = resolve(__dirname, "../../../../../../AutoSV/refine.py");
const cwd = resolve(__dirname, "../../../../../../temp");
const file = join(cwd, "captcha.png");
const png = Buffer.from("89504e470d0a1a0a", "hex");

// refine.py takes no arguments and reads captcha.png from its working directory.
// Send prompts to a dialog or stderr and reserve stdout for the answer.
function promptForAnswer(signal) {
    return new Promise((resolveAnswer, reject) => {
        const child = spawn("python", ["-B", script], {
            cwd, signal, stdio: ["inherit", "pipe", "inherit"]
        });
        let output = "";
        let failed = false;
        child.on("error", () => { failed = true; });
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", chunk => {
            if (failed) return;
            if (output.length + chunk.length > 1024) {
                failed = true;
                child.kill();
                return;
            }
            output += chunk;
        });
        child.once("close", code => {
            if (failed || code !== 0) return reject(new ApiError("SERVICE_UNAVAILABLE"));
            resolveAnswer(output.trim());
        });
    });
}

module.exports = async function refine(image, { signal } = {}) {
    if (!Buffer.isBuffer(image) || !image.subarray(0, 8).equals(png) || image.length > 1048576) {
        throw new ApiError("SERVICE_UNAVAILABLE");
    }
    signal?.throwIfAborted();
    let handle;
    try {
        await mkdir(cwd, { recursive: true });
        // Exclusive creation prevents a second lookup from replacing the active image.
        handle = await open(file, "wx", 0o600);
        try {
            await handle.writeFile(image, { signal });
        } finally {
            await handle.close();
        }
        const answer = await promptForAnswer(signal);
        signal?.throwIfAborted();
        if (!/^-?[a-zA-Z0-9]{1,32}$/.test(answer)) throw new ApiError("SERVICE_UNAVAILABLE");
        return answer;
    } catch {
        signal?.throwIfAborted();
        throw new ApiError("SERVICE_UNAVAILABLE");
    } finally {
        if (handle) await rm(file, { force: true });
    }
};
