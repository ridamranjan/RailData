"use strict";

const { searchInput } = require("../validation/search");
const { search } = require("./database");

module.exports = function stationSearch(input, includeCodes, { databaseFile, count } = {}) {
    const { query, limit } = searchInput(input, count);
    const stations = search(query.toUpperCase(), limit, databaseFile, includeCodes);
    return {success:true,data:{query,count:stations.length,stations}};
};
