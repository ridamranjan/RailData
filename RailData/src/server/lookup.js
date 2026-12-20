"use strict";

const { ApiError } = require("../common/error");
const { requireGet } = require("./request");
const schedules = require("../api/v1/train-information/request");
const byNumber = require("../api/v1/train-by-number/request");
const stationAmenities = require("../api/v1/station-amenities/request");
const timetable = require("../api/v1/station-timetable/request");
const stationLocation = require("../api/v1/station-location-on-map/request");
const liveCoach = require("../api/v1/coach-layout/live");
const coachLayout = require("../api/v1/coach-layout/request");
const liveStation = require("../api/v1/live-station/request");
const stationByCode = require("../api/v1/station-by-code/request");
const averageDelay = require("../api/v1/average-train-delay/request");
const liveStatus = require("../api/v1/live-train-status/request");
const trainHistory = require("../api/v1/train-history/request");
const byCategory = require("../api/v1/trains-by-category/request");
const directorySearches = new Map([
    ["station-autocomplete", require("../api/v1/station-autocomplete/request")],
    ["train-autocomplete", require("../api/v1/train-autocomplete/request")],
    ["trains-by-category", byCategory],
    ["stations-by-name", require("../api/v1/stations-by-name/request")],
]);
const byName = require("../api/v1/trains-by-name/request");

function providerLabel(names, value) {
    return names.find(name => name.toLowerCase() === value.toLowerCase()) ?? "unknown";
}

function logValue(endpoint, value, mode, exactStation) {
    if (endpoint === "coach-layout" && !mode) {
        return /^[a-z0-9]{2}(-\d\d)?$/i.test(value) ? value.toUpperCase() : "invalid";
    }
    if (exactStation || endpoint === "station-amenities") {
        return /^[a-z][a-z0-9]{0,4}$/i.test(value) ? value.toUpperCase() : "invalid";
    }
    if (directorySearches.has(endpoint)) return ":query";
    if (endpoint === "trains-by-name") return ":name";
    return /^\d{5}$/.test(value) ? value : "invalid";
}

module.exports = function createLookup({ databaseFile, stationBoards, coachCache, timetableDb }) {
    return async function lookupRoute(context, match, preview, nameComparison) {
        const { req, res, params, signal, providerLog, send, track, bill } = context;
        const [, endpoint, mode, requestedProvider, value] = match ?? [];
        const coach = endpoint === "coach-layout";
        const live = endpoint === "live-train-status";
        const historical = endpoint === "train-history" || endpoint === "average-train-delay";
        const suggest = directorySearches.has(endpoint);
        const isLocation = endpoint === "station-location-on-map";
        const exactStation =
            endpoint === "live-station" ||
            isLocation ||
            endpoint === "station-by-code" ||
            endpoint === "station-timetable";
        const isBoard = endpoint === "station-timetable";
        const boardProvider = isBoard
            ? (requestedProvider ?? params.get("provider") ?? timetable.providers[0])
            : null;
        if (
            ((coach && mode !== "request") || suggest || exactStation || historical) &&
            mode &&
            !(isBoard && mode === "request")
        )
            throw new ApiError("NOT_FOUND");
        const provider = requestedProvider?.toLowerCase() === "fallback" ? "Seqential" : requestedProvider;
        const request =
            endpoint === "station-amenities"
                ? stationAmenities
                : endpoint === "trains-by-name"
                  ? byName
                  : endpoint === "train-by-number"
                    ? byNumber
                    : schedules;
        const directorySearch = directorySearches.get(preview?.[1] ?? endpoint);
        if (match) {
            let prefix = "/api/v1/" + endpoint + "/";
            if (live) {
                prefix +=
                    "request/" +
                    providerLabel(
                        [...liveStatus.providers, "Sequential", "Consensus"],
                        requestedProvider ?? liveStatus.defaultProvider,
                    ) +
                    "/";
            } else if (isBoard) {
                prefix +=
                    "request/" +
                    providerLabel([...timetable.providers, "Consensus", "Sequential"], boardProvider) +
                    "/";
            } else if (mode) {
                const label = coach
                    ? (liveCoach.provider(provider) ?? "unknown")
                    : providerLabel([...request.providers, "Consensus", "Seqential"], provider);
                prefix += mode + "/" + label + "/";
            }
            const initialUsage =
                coach || live || historical || exactStation || suggest || request === byName ? 0 : null;
            track(prefix + logValue(endpoint, value, mode, exactStation), initialUsage);
        }
        requireGet(req, res);
        if (coach) {
            bill(0);
            if (!mode && (params.size > 1 || (params.size && !params.has("seat"))))
                throw new ApiError("BAD_REQUEST");
            const result = mode
                ? await liveCoach(provider, value, params, signal, coachCache)
                : coachLayout(value, params.get("seat") ?? undefined);
            bill(1);
            return send(result);
        }
        if (live) {
            res.setHeader("Cache-Control", "no-store");
            if (mode === "database") throw new ApiError("NOT_FOUND");
            if (params.size && (params.size !== 1 || !params.has("date"))) throw new ApiError("BAD_REQUEST");
            let result;
            try {
                result = await liveStatus(value, {
                    databaseFile,
                    provider: requestedProvider,
                    date: params.get("date") ?? undefined,
                    providerLog,
                    signal,
                });
            } finally {
                bill(providerLog.length);
            }
            return send(result);
        }
        if (historical) {
            bill(0);
            if (params.size && (endpoint !== "train-history" || params.size !== 1 || !params.has("date")))
                throw new ApiError("BAD_REQUEST");
            const result =
                endpoint === "average-train-delay"
                    ? averageDelay(value, { databaseFile })
                    : await trainHistory(value, {
                          date: params.get("date") ?? undefined,
                          databaseFile,
                          signal,
                      });
            bill(1);
            return send(result);
        }
        if (exactStation) {
            res.setHeader("Cache-Control", "no-store");
            bill(0);
            const dates = params.getAll("date");
            if (
                (isBoard && requestedProvider && params.has("provider")) ||
                params.getAll("provider").length > 1
            )
                throw new ApiError("BAD_REQUEST");
            if (dates.length > 1) throw new ApiError("INVALID_DATE");
            let result;
            try {
                result = isBoard
                    ? await timetable(value, {
                          databaseFile: timetableDb,
                          provider: boardProvider,
                          providerLog,
                          date: dates[0],
                          signal,
                      })
                    : endpoint === "live-station"
                      ? await liveStation(value, { params, read: stationBoards, databaseFile })
                      : isLocation
                        ? stationLocation(value, { databaseFile })
                        : stationByCode(value, { databaseFile });
            } finally {
                bill(providerLog.length || (result ? 1 : 0));
            }
            return send(result);
        }
        if (request === stationAmenities) {
            res.setHeader("Cache-Control", "no-store");
            const result = await request(value, {
                provider,
                databaseFile,
                signal,
                storedOnly: mode === "database",
            });
            return send(result);
        }
        if (preview || suggest || nameComparison || request === byName) {
            let name;
            try {
                name = decodeURIComponent(preview?.[2] ?? nameComparison?.[1] ?? value);
            } catch {
                throw new ApiError("BAD_REQUEST");
            }
            const counts = params.getAll("count");
            if (counts.length > 1) throw new ApiError("BAD_REQUEST");
            // Type-ahead previews never enter the public API request log.
            if (preview) {
                res.setHeader("Cache-Control", "no-store");
                bill(0);
                return send(directorySearch(name, { databaseFile, count: counts[0] }));
            }
            const lookup = suggest
                ? directorySearch
                : nameComparison
                  ? byName.compare
                  : mode === "request"
                    ? byName
                    : byName.readStored;
            res.setHeader("Cache-Control", "no-store");
            const result = await lookup(name, {
                provider,
                count: counts[0],
                providerLog,
                databaseFile,
                signal,
            });
            if (!nameComparison) {
                bill(Math.ceil(result.data.count / 10));
            }
            return send(result);
        }
        const trainNumber = value;
        let result;
        if (mode === "database") {
            const storedConsensus =
                endpoint === "train-information" && provider.toLowerCase() === "consensus";
            if (storedConsensus) {
                bill(0);
            }
            result = request.readStored(trainNumber, { provider, databaseFile });
            if (storedConsensus) {
                bill(1);
            }
        } else {
            res.setHeader("Cache-Control", "no-store");
            const defaultProvider = endpoint === "train-by-number" ? undefined : "Consensus";
            result = await request(trainNumber, {
                provider: provider ?? defaultProvider,
                signal,
                databaseFile,
                providerLog,
            });
        }
        return send(result);
    };
};
