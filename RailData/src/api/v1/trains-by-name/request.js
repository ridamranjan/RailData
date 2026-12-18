"use strict";

const { searchInput } = require("../../../common/validation/search");
const db = require("../../../common/trains/database");
const { providers, providerKey, project } = require("../../../common/trains/projection");

function search(name, { provider, databaseFile, count } = {}) {
    const { query, limit } = searchInput(name, count);
    const key = providerKey(provider);
    return {query,key,matches:db.directoryRows(query.toUpperCase(),databaseFile,limit)};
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
