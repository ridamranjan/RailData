"use strict";

const { ApiError } = require("../error");
const { byCode } = require("./database");

module.exports = function lookupStation(input, { databaseFile } = {}) {
    if (typeof input !== "string" || !/^[a-zA-Z][a-zA-Z0-9]{0,4}$/.test(input)) {
        throw new ApiError("INVALID_STATION_CODE");
    }
    const query = input.toUpperCase();
    const stations = byCode(query, databaseFile);
    if (!stations.length) throw new ApiError("STATION_NOT_FOUND");
    return { query, stations };
};
