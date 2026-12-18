"use strict";

const { createServer } = require("node:http");
const createLogs = require("./monitoring/logs");
const createRouter = require("./server/routes");
const handleRequest = require("./server/request");

function createTrainServer({ databaseFile, refreshManager, autoMapSync = false } = {}) {
    const pnrRequest = require("./api/v1/pnr-status/request")();
    const reservationCache = require("./common/reservation-cache")(databaseFile);
    const chartRequest = require("./api/v1/reservation-chart/request")(reservationCache);
    const logs = createLogs(databaseFile ? ":memory:" : undefined);
    const stationBoards = require("./api/v1/live-station/sync")(databaseFile);
    const nationwide = require("./api/v1/live-train-map/request").create(databaseFile);
    const coachCache = require("./api/v1/coach-layout/database")(databaseFile);
    const timetableDb =
        databaseFile === ":memory:" ? new (require("node:sqlite").DatabaseSync)(":memory:") : databaseFile;
    const router = createRouter({
        databaseFile,
        refreshManager,
        pnrRequest,
        reservationCache,
        chartRequest,
        logs,
        stationBoards,
        nationwide,
        coachCache,
        timetableDb,
    });
    const server = createServer(handleRequest(router.dispatch, logs, databaseFile));
    server.once("close", router.close);
    if (databaseFile === ":memory:") server.once("close", () => timetableDb.close());
    if (autoMapSync) {
        server.once("listening", nationwide.start);
        server.once("listening", stationBoards.start);
    }
    server.once("close", stationBoards.close);
    server.once("close", nationwide.close);
    server.once("close", coachCache.close);
    server.once("close", reservationCache.close);
    server.once("close", logs.close);
    return server;
}

if (require.main === module) require("./server/lifecycle")(createTrainServer);

module.exports = createTrainServer;
