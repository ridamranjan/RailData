"use strict";

const { ApiError } = require("../common/error");
const createLookup = require("./lookup");
const { requireGet } = require("./request");
const assets = require("./assets");
const { routes } = require("./registry");
const schedules = require("../api/v1/train-information/request");

const fogReport = require("../api/v1/fog-affected-trains/request");
const cancellations = require("../api/v1/cancelled-trains/request");

const seatAvailability = require("../api/v1/seat-availability/request");
const trainFare = require("../api/v1/train-fare/request");

const stationRoutes = require("../api/v1/station-routes/request");
const betweenStations = require("../api/v1/trains-between-stations/request");

function pattern(kind, suffix) {
    const slugs = routes.filter(route => route.kind === kind).map(route => route.slug);
    return new RegExp("^/api/v1/(" + slugs.join("|") + ")" + suffix + "$");
}

const lookupPath = pattern("lookup", "/(?:(request|database)/([^/]+)/)?([^/]+)/?");
const journeyPath = pattern("journey", "/([^/]+)/([^/]+)/?");
const reservationPath = pattern(
    "reservation",
    "/(?:request/(IndianRailways|ConfirmTKT|ixigo)/)?([^/]+)/([^/]+)/([^/]+)/?",
);
const chartRoute = pattern("chart", "/([^/]+)/([^/]+)/?");
const reportRoute = pattern("report", "/?");
const mapRoute = pattern("map", "/?");
const pnrRoute = pattern("pnr", "(?:/.*)?");

module.exports = function createRouter({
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
}) {
    const lookup = createLookup({ databaseFile, stationBoards, coachCache, timetableDb });
    let refresh = refreshManager;
    function close() {
        if (!refreshManager) refresh?.close();
    }

    function syncRequest(req, res, path, send) {
        const trigger = path === "/sync/refresh";
        if (req.method !== (trigger ? "POST" : "GET")) throw new ApiError("METHOD_NOT_ALLOWED");
        if (
            trigger &&
            (req.headers["x-raildata-refresh"] !== "1" ||
                (req.headers.origin && req.headers.origin !== "http://" + req.headers.host) ||
                !/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host))
        ) {
            res.statusCode = 403;
            return send({ success: false });
        }
        refresh ??= require("../refresh").manager();
        if (trigger) {
            stationBoards.sync();
            for (const job of refresh.snapshot().jobs) {
                if (!job.due) continue;
                refresh.run(job.name)?.catch(error => console.error(job.name, "sync failed", error.message));
            }
        }
        res.setHeader("Cache-Control", "no-store");
        const status = refresh.snapshot();
        return send({ ...status, jobs: [...status.jobs, nationwide.status(), stationBoards.status()] });
    }

    // Signal publication only. The existing map API still serves and accounts for each snapshot.
    function atlasEvents({ req, res, params }) {
        requireGet(req, res);
        if (params.size) throw new ApiError("BAD_REQUEST");
        res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-store, no-transform",
            "X-Accel-Buffering": "no",
        });
        function write(message) {
            if (res.destroyed || res.writableEnded) return;
            if (!req.socket.server.listening || res.writableNeedDrain) return res.end();
            res.write(message);
        }
        const notify = revision => write("data: " + revision + "\n\n");
        const unsubscribe = nationwide.subscribe(notify);
        const heartbeat = setInterval(() => write(": alive\n\n"), 15000).unref();
        res.once("close", () => {
            clearInterval(heartbeat);
            unsubscribe();
        });
        notify(nationwide.revision());
    }

    async function dispatch(context) {
        const { req, res, path, params, signal, send, track, bill } = context;
        if (pnrRoute.test(path)) {
            if (
                !/^\/api\/v1\/pnr-status\/request\/(?:IndianRailways|redBus|ConfirmTKT|eRail|PaytmTickets|Sequential|Consensus)$/.test(
                    path,
                )
            ) {
                res.setHeader("Cache-Control", "private, no-store");
                throw new ApiError("NOT_FOUND");
            }
            const result = await pnrRequest(req, res, signal);
            return send(result);
        }
        if (path === "/sync/status" || path === "/sync/refresh") {
            return syncRequest(req, res, path, send);
        }
        if (path === "/rail-atlas/events") return atlasEvents(context);
        const national = mapRoute.test(path);
        const match = path.match(lookupPath);
        const preview = path.match(
            /^\/playground\/suggestions\/(train-autocomplete|station-autocomplete)\/([^/]+)$/,
        );
        const nameComparison = path.match(/^\/playground\/comparison\/trains-by-name\/([^/]+)$/);
        if (match || preview || nameComparison) {
            return lookup(context, match, preview, nameComparison);
        }
        const comparison = path.match(/^\/playground\/comparison\/(\d{5})$/);
        const reportPath = path.match(reportRoute)?.[1];
        const dailyReport =
            reportPath === "fog-affected-trains"
                ? fogReport
                : reportPath === "cancelled-trains"
                  ? cancellations
                  : null;
        const between = path.match(journeyPath);
        const reservation = path.match(reservationPath);
        const chartPath = path.match(chartRoute);
        if (
            !chartPath &&
            !reservation &&
            !national &&
            !between &&
            !dailyReport &&
            !comparison &&
            !assets.has(path) &&
            path !== "/logs/data" &&
            path !== "/health/recent"
        )
            throw new ApiError("NOT_FOUND");
        requireGet(req, res);
        if (chartPath) {
            const [, , trainNo, station] = chartPath;
            const valid = /^\d{5}$/.test(trainNo) && /^[a-z][a-z0-9]{0,4}$/i.test(station);
            track(valid ? path : "/api/v1/reservation-chart/invalid");
            bill(0);
            res.setHeader("Cache-Control", "no-store");
            const result = await chartRequest(trainNo, station, params, signal);
            bill(1);
            return send(result);
        }
        if (reservation) {
            const [, slug, reservationProvider, number, from, to] = reservation;
            const lookup = slug === "train-fare" ? trainFare : seatAvailability;
            const safe = /^\d{5}$/.test(number) && [from, to].every(c => /^[a-z][a-z0-9]{0,4}$/i.test(c));
            const logPath =
                "/api/v1/" +
                slug +
                "/" +
                (reservationProvider ? "request/" + reservationProvider + "/" : "") +
                (safe ? [number, from.toUpperCase(), to.toUpperCase()].join("/") : "invalid");
            track(logPath);
            res.setHeader("Cache-Control", "no-store");
            bill(0);
            const result = await lookup(number, from, to, params, {
                signal,
                provider: reservationProvider,
                cache: reservationCache,
            });
            bill(1);
            return send(result);
        }
        if (national) {
            track("/api/v1/live-train-map");
            bill(0);
            res.setHeader("Cache-Control", "no-store");
            if (params.size) throw new ApiError("BAD_REQUEST");
            const result = await nationwide();
            res.setHeader("X-Map-Revision", nationwide.revision());
            bill(1);
            return send(result);
        }
        if (between) {
            const [, slug, from, to] = between;
            const label = between
                .slice(2)
                .map(code => (/^[a-z][a-z0-9]{0,4}$/i.test(code) ? code.toUpperCase() : "invalid"))
                .join("/");
            track("/api/v1/" + slug + "/" + label);
            bill(0);
            for (const key of params.keys()) {
                if (!["via", "date"].includes(key) || params.getAll(key).length !== 1)
                    throw new ApiError("BAD_REQUEST");
            }
            const lookup = slug === "station-routes" ? stationRoutes : betweenStations;
            const result = lookup(from, to, {
                databaseFile,
                via: params.get("via") ?? undefined,
                date: params.get("date") ?? undefined,
            });
            bill(result.data.count ? 1 : 0);
            return send(result);
        }
        if (dailyReport) {
            track(path);
            res.setHeader("Cache-Control", "no-store");
            bill(0);
            if (params.getAll("date").length > 1) throw new ApiError("BAD_REQUEST");
            if (dailyReport === fogReport && [...params.keys()].some(key => key !== "date"))
                throw new ApiError("BAD_REQUEST");
            const result = dailyReport({ databaseFile, date: params.get("date") ?? undefined });
            bill(1);
            return send(result);
        }
        if (path === "/logs/data" || path === "/health/recent") {
            res.setHeader("Cache-Control", "no-store");
            return send(path === "/logs/data" ? logs.read() : logs.recent());
        }
        if (assets.has(path)) return assets.serve(path, res);
        if (comparison) {
            return send(schedules.readComparison(comparison[1], { databaseFile }));
        }
    }
    return { dispatch, close };
};
