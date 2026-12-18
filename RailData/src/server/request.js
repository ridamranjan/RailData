"use strict";

const { ApiError } = require("../common/error");
const { errorResponse } = require("../common/response");
const normalizedView = require("../common/normalized-view");

module.exports = function handleRequest(dispatch, logs, databaseFile) {
    return async (req, res) => {
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        const providerLog = [];
        let usage = null;

        // Only explicitly sanitized paths enter the request log.
        function track(safePath, initialUsage = 0) {
            const start = performance.now();
            usage = initialUsage;
            res.once("finish", () => {
                logs.record(safePath, res.statusCode, performance.now() - start, providerLog, usage);
            });
        }

        function bill(units) {
            usage = units;
            res.setHeader("X-API-Usage", String(units));
        }

        try {
            const path = req.url.split("?")[0];
            const params = new URLSearchParams(req.url.slice(path.length));
            const endpoint = path.startsWith("/api/v1/") && path.split("/")[3];
            if (endpoint) res.appendHeader("Vary", "X-RailData-View");
            const send = value => {
                if (
                    endpoint &&
                    req.headers["x-raildata-view"] === "normalized" &&
                    value?.success &&
                    value.data
                ) {
                    value = normalizedView.response(endpoint, value, {
                        databaseFile,
                        stationCode: path.split("/").filter(Boolean).at(-1),
                    });
                    res.setHeader("X-RailData-View", "normalized");
                }
                res.end(JSON.stringify(value));
            };
            await dispatch({
                send,
                req,
                res,
                path,
                params,
                signal: controller.signal,
                providerLog,
                track,
                bill,
            });
        } catch (error) {
            if (res.destroyed) return;
            const body = errorResponse(error);
            res.statusCode = body.status;
            res.end(JSON.stringify(body));
        }
    };
};

module.exports.requireGet = function requireGet(req, res) {
    if (req.method === "GET") return;
    res.setHeader("Allow", "GET");
    throw new ApiError("METHOD_NOT_ALLOWED");
};
