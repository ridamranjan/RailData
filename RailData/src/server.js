"use strict";

const { createServer } = require("node:http");
const { ApiError } = require("./common/error");
const { errorResponse } = require("./common/response");
const request = require("./api/v1/train-information/request");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");

const assets = new Map([
    ["/", ["index.html", "text/html"]],
    ["/playground", ["index.html", "text/html"]],
    ["/playground/", ["index.html", "text/html"]],
    ["/playground/app.js", ["app.js", "text/javascript"]],
    ["/playground/style.css", ["style.css", "text/css"]],
    ["/playground/train.svg", ["train.svg", "image/svg+xml"]]
]);

function createTrainServer({ databaseFile } = {}) {
    return createServer(async (req, res) => {
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        try {
            const path = req.url.split("?")[0];
            const match = path.match(/^\/api\/v1\/train-information\/(?:(request|database)\/([^/]+)\/)?([^/]+)\/?$/);
            const comparison = path.match(/^\/playground\/comparison\/(\d{5})$/);
            if (!match && !comparison && !assets.has(path)) throw new ApiError("NOT_FOUND");
            if (req.method !== "GET") {
                res.setHeader("Allow", "GET");
                throw new ApiError("METHOD_NOT_ALLOWED");
            }
            if (assets.has(path)) {
                const [name, type] = assets.get(path);
                const content = await readFile(join(__dirname, "../frontend/playground", name));
                res.setHeader("Content-Type", type + "; charset=utf-8");
                res.setHeader("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
                return res.end(content);
            }
            if (comparison) {
                return res.end(JSON.stringify(request.readComparison(comparison[1], { databaseFile })));
            }
            const [, mode, provider, trainNumber] = match;
            let result;
            if (mode === "request") {
                result = await request(trainNumber, { provider, signal: controller.signal, databaseFile });
            } else if (mode === "database") {
                result = request.readStored(trainNumber, { provider, databaseFile });
            } else {
                result = request.readCombined(trainNumber, { databaseFile });
            }
            res.end(JSON.stringify(result));
        } catch (error) {
            if (res.destroyed) return;
            const body = errorResponse(error);
            res.statusCode = body.status;
            res.end(JSON.stringify(body));
        }
    });
}

if (require.main === module) {
    createTrainServer().listen(3000, "127.0.0.1", () => {
        console.log("RailData listening on http://127.0.0.1:3000");
    });
}

module.exports = createTrainServer;
