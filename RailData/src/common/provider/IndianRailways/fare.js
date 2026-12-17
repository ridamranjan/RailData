"use strict";
const {submit}=require("./journey");
const {ApiError}=require("../../error");

function amount(value) {
    if (typeof value==="string" && /^\d+(?:\.\d+)?$/.test(value.trim())) value=Number(value);
    return Number.isFinite(value) && value>=0 ? value : null;
}

function parse(raw,query) {
    if (raw?.flag==="NO" || /captcha/i.test(raw?.errorMessage || "")) throw new ApiError("CAPTCHA_REJECTED");
    if (raw?.errorMessage) throw new ApiError("FARE_UNAVAILABLE");
    const totalFare=amount(raw?.totalFare);
    if (totalFare===null || typeof raw?.trainName!=="string" || !raw.trainName.trim() ||
        (raw.trainNumber!=null && String(raw.trainNumber)!==query.trainNo)) throw new ApiError("SERVICE_UNAVAILABLE");
    const breakdown={};
    for (const key of ["baseFare","reservationCharge","superfastCharge","fuelAmount","totalConcession",
        "tatkalFare","goodsServiceTax","otherCharge","cateringCharge","dynamicFare","wpServiceTax"])
        breakdown[key]=amount(raw[key]);
    return {success:true,data:{...query,trainName:raw.trainName.trim(),distanceKm:amount(raw.distance),
        currency:"INR",totalFare,breakdown}};
}

async function fare(query,options) {
    const raw=await submit(query,"FARE/FareEnquiry.html?locale=e","FARE",options);
    return parse(raw,query);
}

module.exports={fare,parse};
