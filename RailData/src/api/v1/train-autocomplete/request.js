"use strict";

const { ApiError } = require("../../../common/error");
const db = require("../../../common/trains/database");

module.exports = function autocomplete(input, { databaseFile, count = 10 } = {}) {
    if (typeof input !== "string" || /[\x00-\x1f\x7f]/.test(input) ||
        !/^(?:[1-9]\d?|100)$/.test(String(count))) throw new ApiError("BAD_REQUEST");
    const query = input.trim().replace(/\s+/g," ");
    if (!query || query.length > 160) throw new ApiError("BAD_REQUEST");
    const trains = db.autocomplete(query.toUpperCase(), Number(count), databaseFile);
    return {success:true,data:{query,count:trains.length,trains}};
};
