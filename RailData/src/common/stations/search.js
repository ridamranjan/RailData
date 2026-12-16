"use strict";

const { ApiError } = require("../error");
const { search } = require("./database");

module.exports = function stationSearch(input, includeCodes, { databaseFile, count = 10 } = {}) {
    if (typeof input !== "string" || /[\x00-\x1f\x7f]/.test(input) ||
        !/^(?:[1-9]\d?|100)$/.test(String(count))) throw new ApiError("BAD_REQUEST");
    const query = input.trim().replace(/\s+/g," ");
    if (!query || query.length > 160) throw new ApiError("BAD_REQUEST");
    const stations = search(query.toUpperCase(), Number(count), databaseFile, includeCodes);
    return {success:true,data:{query,count:stations.length,stations}};
};
