"use strict";
const {ApiError}=require("../../error");
const enquiry=require("./enquiry");

function submit(query,page,inputPage,options) {
    return enquiry(query.trainNo,page,async json=>{
        const stations=await json("FetchAutoComplete");
        if (!Array.isArray(stations) || !stations.length) throw new ApiError("SERVICE_UNAVAILABLE");
        const label=code=>{
            const value=stations.find(s=>typeof s==="string" && s.endsWith(" - "+code));
            if (!value) throw new ApiError("STATION_NOT_FOUND");
            return value;
        };
        return {inputPage,dt:query.date.split("-").reverse().join("-"),
            sourceStation:label(query.from),destinationStation:label(query.to),classc:query.class,quota:query.quota};
    },options);
}

module.exports = { submit };
