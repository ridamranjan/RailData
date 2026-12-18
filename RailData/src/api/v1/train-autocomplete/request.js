"use strict";

const { searchInput } = require("../../../common/validation/search");
const db = require("../../../common/trains/database");

module.exports = function autocomplete(input, { databaseFile, count } = {}) {
    const { query, limit } = searchInput(input, count);
    const trains = db.autocomplete(query.toUpperCase(), limit, databaseFile);
    return {success:true,data:{query,count:trains.length,trains}};
};
