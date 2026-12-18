"use strict";
const { journey, classes, quotas } = require("../../../common/reservations/journey");
const reservationProvider = require("../../../common/reservations/providers");
const { ApiError } = require("../../../common/error");

module.exports=function request(trainNo,origin,destination,params,options={}) {
    const query=journey(trainNo,origin,destination,params);
    const { provider, adapter } = reservationProvider(options.provider);
    if (provider !== "indianrailways" && params?.has("date")) throw new ApiError("BAD_REQUEST");
    const lookup = adapter.fare;
    if (!options.cache) return lookup(query,options);
    return options.cache.get("fare",provider,query,signal=>lookup(query,{...options,signal}),options.signal);
};

module.exports.classes=classes;
module.exports.quotas=quotas;
