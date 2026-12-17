"use strict";
const {ApiError}=require("../../error");
const {submit}=require("./journey");

function parse(raw,query) {
    if (raw?.flag==="NO" || /captcha/i.test(raw?.errorMessage || "")) throw new ApiError("CAPTCHA_REJECTED");
    if (String(raw?.errorMessage ?? "").trim()) throw new ApiError("AVAILABILITY_UNAVAILABLE");
    if (!Array.isArray(raw?.avlDayList) || typeof raw.trainName!=="string" || !raw.trainName.trim())
        throw new ApiError("INVALID_SEAT_CALENDAR");
    const number=String(raw.trainNumber ?? "").trim().split(/\s*-\s*/)[0];
    if (number && number.padStart(5,"0")!==query.trainNo) throw new ApiError("SEAT_TRAIN_MISMATCH");

    const availability=raw.avlDayList.map(row=>{
        // The official form spells these fields "availablity".
        const day=row?.availablityDate ?? row?.availabilityDate;
        const status=row?.availablityStatus ?? row?.availabilityStatus;
        const text=String(day ?? "").trim();
        const match=/^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(text);
        const date=match ? [match[3],match[2].padStart(2,"0"),match[1].padStart(2,"0")].join("-") : text;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || typeof status!=="string" || !status.trim())
            throw new ApiError("INVALID_SEAT_CALENDAR");
        if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date)
            throw new ApiError("INVALID_SEAT_CALENDAR");
        return {date,status:status.trim()};
    });
    return {success:true,data:{...query,trainName:raw.trainName.trim(),count:availability.length,availability}};
}

async function availability(query,options) {
    const raw=await submit(query,"SEAT/SeatAvailability.html?locale=e","SEAT",options);
    return parse(raw,query);
}

module.exports={availability,parse};
