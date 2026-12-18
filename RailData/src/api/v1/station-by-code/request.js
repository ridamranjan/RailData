"use strict";

const lookupStation = require("../../../common/stations/lookup");

module.exports = function stationByCode(input, options) {
    const { query, stations } = lookupStation(input, options);
    return {success:true, data:{query, count:stations.length, stations}};
};
