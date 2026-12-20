"use strict";

const { spawn } = require("node:child_process");
const { resolve } = require("node:path");
const { ApiError } = require("../../error");

const script = resolve(__dirname, "../../../../AutoSV/handler.py");
const png = Buffer.from("89504e470d0a1a0a", "hex");

function createRefiner(command, args) {
    return async function refine(image, { signal } = {}) {
        if (!Buffer.isBuffer(image) || image.length > 1048576 || !image.subarray(0, 8).equals(png)) {
            throw new ApiError("SERVICE_UNAVAILABLE");
        }

        // Enquiries supply a deadline covering the entire upstream session.
        const deadline = signal ?? AbortSignal.timeout(120000);
        deadline.throwIfAborted();
        try {
            const answer = await new Promise((resolveAnswer, reject) => {
                // One raw PNG to stdin EOF, one answer on stdout, diagnostics on stderr.
                const child = spawn(command, args, {
                    signal: deadline, killSignal: "SIGKILL", stdio: ["pipe", "pipe", "inherit"]
                });
                let output = "";
                let failure;
                function fail(error) {
                    if (failure) return;
                    failure = error;
                    child.stdin.destroy();
                    child.stdout.destroy();
                    if (!child.killed && child.exitCode === null && child.signalCode === null) {
                        child.kill("SIGKILL");
                    }
                }

                child.on("error", fail);
                child.stdin.on("error", fail);
                child.stdout.on("error", fail);
                child.stdout.setEncoding("utf8");
                child.stdout.on("data", chunk => {
                    if (output.length + chunk.length > 1024) {
                        fail(new Error("Handler output exceeded the limit"));
                        return;
                    }
                    output += chunk;
                });
                child.once("close", code => {
                    if (failure || code !== 0 || !child.stdin.writableFinished) {
                        reject(failure ?? new Error("Handler did not complete successfully"));
                        return;
                    }
                    resolveAnswer(output.trim());
                });
                child.stdin.end(image);
            });
            deadline.throwIfAborted();
            if (!/^-?[a-zA-Z0-9]{1,32}$/.test(answer)) throw new ApiError("SERVICE_UNAVAILABLE");
            return answer;
        } catch {
            deadline.throwIfAborted();
            throw new ApiError("SERVICE_UNAVAILABLE");
        }
    };
}

module.exports = createRefiner("python", ["-B", script]);
module.exports.createRefiner = createRefiner;
