"use strict";

const { ApiError } = require("../../../common/error");
const { byCode } = require("../../../common/stations/database");

module.exports = function stationByCode(input, { databaseFile } = {}) {
    if (typeof input !== "string" || !/^[a-zA-Z][a-zA-Z0-9]{0,4}$/.test(input)) {
        throw new ApiError("INVALID_STATION_CODE");
    }
    const query = input.toUpperCase();
    const stations = byCode(query, databaseFile);
    if (!stations.length) throw new ApiError("STATION_NOT_FOUND");
    return {success:true, data:{query, count:stations.length, stations}};
};
