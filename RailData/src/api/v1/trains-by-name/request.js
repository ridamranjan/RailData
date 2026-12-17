"use strict";

const { ApiError } = require("../../../common/error");
const db = require("../../../common/trains/database");
const { providers, providerKey, project } = require("../train-by-number/request");

function search(name, { provider, databaseFile, count = 10 } = {}) {
    if (typeof name !== "string" || /[\x00-\x1f\x7f]/.test(name)) throw new ApiError("BAD_REQUEST");
    if (!/^(?:[1-9]\d?|100)$/.test(String(count))) throw new ApiError("BAD_REQUEST");
    const query = name.trim().replace(/\s+/g," ");
    if (!query || query.length > 160) throw new ApiError("BAD_REQUEST");
    const key = providerKey(provider);
    return {query,key,matches:db.directoryRows(query.toUpperCase(),databaseFile,Number(count))};
}

function lookup(name,options) {
    const {query,key,matches}=search(name,options);
    const trains=matches.map(match=>project(match,key,true)).filter(train=>train.scheduleFetchedAt);
    return {success:true,data:{query,count:trains.length,trains}};
}

module.exports=async (name,options)=>lookup(name,options);
module.exports.providers=providers;
module.exports.readStored=lookup;
module.exports.compare = (name, options) => {
    const {query,matches} = search(name,options);
    const records = Object.fromEntries(providers.map(provider=>[provider,matches
        .filter(m=>m.aliases.has(provider) || m.schedules.has(provider)).map(m=>project(m,provider,true))]));
    return {success:true,data:{query,records}};
};
