"use strict";
const {normalize}=require("./normalize");
const {journey,classes,quotas}=require("../../../common/provider/IndianRailways/journey");
const {availability}=require("../../../common/provider/IndianRailways/availability");

const ixigo=require("../../../common/provider/ixigo/reservation");
const confirm=require("../../../common/provider/ConfirmTKT/reservation");
const {ApiError}=require("../../../common/error");

module.exports=async function request(trainNo,origin,destination,params,options={}) {
    const query=journey(trainNo,origin,destination,params);
    const provider=(options.provider ?? "IndianRailways").toLowerCase();
    let lookup=availability;
    if (provider==="confirmtkt" || provider==="ixigo") {
        const adapter=provider==="ixigo"?ixigo:confirm;
        lookup=adapter.availability;
    } else if (provider!=="indianrailways") throw new ApiError("NOT_FOUND");
    // Cache each source before blending so a prediction never inherits a fresh TTL.
    const load=signal=>lookup(query,{...options,signal});
    const result=options.cache && provider!=="confirmtkt"
        ?await options.cache.get("availability",provider,query,load,options.signal)
        :await load(options.signal);
    return normalize(result,provider,query,options.signal,options.cache);
};

module.exports.classes=classes;
module.exports.quotas=quotas;
