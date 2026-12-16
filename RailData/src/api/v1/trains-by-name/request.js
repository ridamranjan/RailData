"use strict";

const { ApiError, formatError } = require("../../../common/error");
const db = require("../../../common/trains/database");
const schedules = require("../train-information/request");
const { providers, trainFields } = require("../train-by-number/request");

function search(name, { provider, databaseFile, count = 10 } = {}) {
    if (typeof name !== "string" || /[\x00-\x1f\x7f]/.test(name)) throw new ApiError("BAD_REQUEST");
    if (!/^(?:[1-9]\d?|100)$/.test(String(count))) throw new ApiError("BAD_REQUEST");
    const query = name.trim().replace(/\s+/g," ");
    if (!query || query.length > 160) throw new ApiError("BAD_REQUEST");
    const key = providers.find(p=>p.toLowerCase() === provider?.toLowerCase());
    if (provider != null && !key) throw new ApiError("BAD_REQUEST");
    return {query,key,matches:db.findByName(query.toUpperCase(),databaseFile,Number(count))};
}

function project(match, provider) {
    const schedule = match.schedules.get(provider);
    const info = schedule?.info;
    const train = trainFields({...info,train_no:match.trainNo,
        train_name:match.aliases.get(provider) ?? match.trainName});
    const duration = info?.travel_time?.match(/^(\d+):([0-5]\d)(?: hrs)?$/);
    if (info?.running_days === "1111111") train.daysOfRun = "DAILY";
    return {...train,sourceDeparture:info?.from_time ?? null,
        travelMinutes:duration ? Number(duration[1])*60 + Number(duration[2]) : null,
        scheduleFetchedAt:schedule?.fetchedAt ?? null};
}

function response({query,key,matches}) {
    const trains = matches.map(match=>project(match,match.selected ?? key ??
        providers.find(p=>match.schedules.has(p)))).filter(train=>train.scheduleFetchedAt != null);
    return {success:true,data:{query,count:trains.length,trains}};
}

async function request(name, options = {}) {
    const seqential = options.provider?.toLowerCase() === "seqential";
    const result = search(name,seqential ? {...options,provider:undefined} : options);
    const {key,matches} = result;
    if (!key && !seqential) return response(result);
    const pending = matches.filter(match=>seqential || !match.schedules.has(key));
    // Keep manual challenges sequential and bound parallel work for other providers.
    async function worker() {
        while (pending.length) {
            options.signal?.throwIfAborted();
            const match = pending.shift();
            const attempts = [];
            try {
                await schedules(match.trainNo,{
                    ...options,provider:seqential ? "Seqential" : key,providerLog:attempts,
                    onSelected:provider=>{ match.selected = provider; }
                });
            } catch (error) {
                options.signal?.throwIfAborted();
                // Skip failed matches without losing other successful schedules.
                if ([404,502,503,504].includes(formatError(error).status)) {
                    match.failed = true;
                    continue;
                }
                throw error;
            } finally {
                for (const entry of attempts) options.providerLog?.push({...entry,trainNo:match.trainNo});
            }
            const source = match.selected ?? key;
            const saved = db.read(source,match.trainNo,options.databaseFile);
            if (saved) match.schedules.set(source,{info:saved.response.data.trainInfo,fetchedAt:saved.fetchedAt});
        }
    }
    await Promise.all(Array.from({length:Math.min(pending.length,seqential || key === "IndianRailways" ? 1 : 3)},worker));
    return response({...result,matches:matches.filter(match=>!match.failed)});
}

module.exports = request;
module.exports.providers = providers;
module.exports.readStored = (name, options) => response(search(name,options));
module.exports.compare = (name, options) => {
    const {query,matches} = search(name,options);
    const records = Object.fromEntries(providers.map(provider=>[provider,matches
        .filter(m=>m.aliases.has(provider) || m.schedules.has(provider)).map(m=>project(m,provider))]));
    return {success:true,data:{query,records}};
};
