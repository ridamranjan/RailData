"use strict";
const {journey,classes,quotas}=require("../../../common/provider/IndianRailways/journey");
const {fare}=require("../../../common/provider/IndianRailways/fare");

const ixigo=require("../../../common/provider/ixigo/reservation");
const confirm=require("../../../common/provider/ConfirmTKT/reservation");
const {ApiError}=require("../../../common/error");

module.exports=function request(trainNo,origin,destination,params,options={}) {
    const query=journey(trainNo,origin,destination,params);
    const provider=(options.provider ?? "IndianRailways").toLowerCase();
    let lookup=fare;
    if (provider==="confirmtkt" || provider==="ixigo") {
        const adapter=provider==="ixigo"?ixigo:confirm;
        if (params?.has("date")) throw new ApiError("BAD_REQUEST");
        lookup=adapter.fare;
    } else if (provider!=="indianrailways") throw new ApiError("NOT_FOUND");
    if (!options.cache) return lookup(query,options);
    return options.cache.get("fare",provider,query,signal=>lookup(query,{...options,signal}),options.signal);
};

module.exports.classes=classes;
module.exports.quotas=quotas;
