"use strict";

const { ApiError, HttpError, formatError } = require("../../../common/error");
const database = require("../../../common/trains/database");
const normalize = require("../../../common/trains/normalize");
const combine = require("../../../common/trains/combine");
const publicResponse = require("./public");

const providers = require("../../../common/provider");
const seqentialOrder = ["IndianRailways", "NTES", "ConfirmTKT", "eRail", "RailYatri"].filter(name => providers.has(name));

function validateTrainNumber(trainNumber) {
    if (typeof trainNumber !== "string" || !/^\d{5}$/.test(trainNumber) || trainNumber === "00000") {
        throw new ApiError("INVALID_TRAIN_NUMBER");
    }
}

function validateLookup(trainNumber, provider) {
    validateTrainNumber(trainNumber);
    const key = [...providers.keys()].find(name => name.toLowerCase() === String(provider).toLowerCase());
    if (!key) throw new ApiError("BAD_REQUEST");
    return key;
}

function readComparison(trainNumber, { databaseFile } = {}) {
    validateTrainNumber(trainNumber);
    const saved=require("../../../common/trains/consensus").comparison(trainNumber,databaseFile);
    if (saved) return saved;
    const rows = database.readAll(trainNumber, databaseFile);
    if (!rows.length) throw new ApiError("TRAIN_NOT_FOUND");
    return combine(rows, true);
}

function readCombined(trainNumber, options) {
    return publicResponse(readComparison(trainNumber, options));
}

function readStored(trainNumber, { provider, databaseFile }) {
    if (String(provider).toLowerCase() === "consensus") {
        validateTrainNumber(trainNumber);
        return require("../../../common/trains/consensus").read(trainNumber,databaseFile)
            ?? readCombined(trainNumber,{databaseFile});
    }
    const key = validateLookup(trainNumber, provider);
    const stored = database.read(key, trainNumber, databaseFile);
    if (!stored) throw new ApiError("TRAIN_NOT_FOUND");
    return publicResponse(stored.response);
}

async function request(trainNumber, { provider = providers.has("NTES") ? "NTES" : "Seqential", signal, timeoutMs, databaseFile, providerLog, onSelected } = {}) {
    const mode = String(provider).toLowerCase();
    if (mode === "consensus" || mode === "seqential") {
        validateTrainNumber(trainNumber);
        signal?.throwIfAborted();
        const attempt = async name => {
            const entry = { provider: name, status: 200, source: "live" };
            providerLog?.push(entry);
            const start = performance.now();
            try {
                return await lookup(trainNumber, name, { signal, timeoutMs, databaseFile }, entry);
            } catch (error) {
                entry.status = error instanceof HttpError ? error.status : formatError(error).status;
                throw error;
            } finally {
                entry.duration = performance.now() - start;
            }
        };
        if (mode === "seqential") {
            let failure;
            for (const name of seqentialOrder) {
                try {
                    const result = await attempt(name);
                    onSelected?.(name);
                    return result;
                } catch (error) {
                    signal?.throwIfAborted();
                    if (!failure || failure.code === "TRAIN_NOT_FOUND") failure = error;
                }
            }
            throw failure;
        }
        const attempts = await Promise.allSettled([...providers.keys()].map(async provider => ({
            provider, data: (await attempt(provider)).data
        })));
        signal?.throwIfAborted();
        const rows = attempts.filter(result => result.status === "fulfilled").map(result => result.value);
        if (!rows.length) {
            const failure = attempts.find(result => result.reason?.code !== "TRAIN_NOT_FOUND");
            throw (failure ?? attempts[0]).reason;
        }
        return publicResponse(combine(rows));
    }
    const key = validateLookup(trainNumber, provider);
    return lookup(trainNumber, key, { signal, timeoutMs, databaseFile });
}

async function lookup(trainNumber, key, { signal, timeoutMs, databaseFile }, entry) {
    signal?.throwIfAborted();
    const stored = database.read(key, trainNumber, databaseFile);
    if (stored) {
        if (entry) entry.source = "local";
        return publicResponse(stored.response);
    }
    return fetchSchedule(trainNumber,key,{signal,timeoutMs,databaseFile});
}

// Called by the sync only after checking the full saved route, independent of the response cache.
async function fetchSchedule(trainNumber,key,{signal,timeoutMs,databaseFile,session}) {
    validateLookup(trainNumber,key);
    const schedule = await providers.get(key)(trainNumber, { signal, timeoutMs, session });
    const result = normalize(schedule, trainNumber);
    signal?.throwIfAborted();
    database.save(key, result, databaseFile, schedule);
    return publicResponse(result);
}

module.exports = request;
module.exports.fetchSchedule = fetchSchedule;
module.exports.readStored = readStored;
module.exports.readCombined = readCombined;
module.exports.readComparison = readComparison;
module.exports.providers = Object.freeze([...providers.keys()]);
