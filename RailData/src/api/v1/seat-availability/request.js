"use strict";
const {normalize}=require("./normalize");
const { journey, classes, quotas } = require("../../../common/reservations/journey");
const reservationProvider = require("../../../common/reservations/providers");

module.exports=async function request(trainNo,origin,destination,params,options={}) {
    const query=journey(trainNo,origin,destination,params);
    const { provider, adapter } = reservationProvider(options.provider);
    const lookup = adapter.availability;
    // Cache each source before blending so a prediction never inherits a fresh TTL.
    const load=signal=>lookup(query,{...options,signal});
    const result=options.cache && provider!=="confirmtkt"
        ?await options.cache.get("availability",provider,query,load,options.signal)
        :await load(options.signal);
    return normalize(result,provider,query,options.signal,options.cache);
};

module.exports.classes=classes;
module.exports.quotas=quotas;
