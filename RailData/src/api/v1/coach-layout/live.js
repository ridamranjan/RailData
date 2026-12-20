"use strict";
const { istDate } = require("../../../common/time");
const {ApiError}=require("../../../common/error");
const sources=new Map([
    ...require("../../../common/ntes-enabled") ? [["NTES",require("../../../common/provider/NTES/live").lookupSpot]] : [],
    ["EaseMyTrip",require("../../../common/provider/EaseMyTrip/coach").lookup],
    ["TrainMate",require("../../../common/provider/TrainMate/coach").lookup]
]);
async function live(name,trainNo,params,signal,cache) {
    const provider=live.provider(name);
    if (!provider) throw new ApiError("BAD_REQUEST");
    if (!/^\d{5}$/.test(trainNo) || trainNo==="00000") throw new ApiError("INVALID_TRAIN_NUMBER");
    if (params.size && (provider!=="NTES" || params.size!==1 || !params.has("date"))) throw new ApiError("BAD_REQUEST");
    const date=params.get("date") ?? istDate();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0,10)!==date) throw new ApiError("INVALID_DATE");
    try {
        signal?.throwIfAborted();
        // A disconnected caller must not cancel another caller's shared lookup.
        const fetchFormation=()=>sources.get(provider)(trainNo,{date,signal:cache?AbortSignal.timeout(15000):signal});
        const data=await (cache?cache.get(provider,trainNo,date,fetchFormation):fetchFormation());
        return {success:true,data:{trainNo,provider,...data}};
    } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(error.status===404?"NOT_FOUND":"SERVICE_UNAVAILABLE");
    }
}
live.providers=[...sources.keys()];
live.provider=name=>live.providers.find(p=>p.toLowerCase()===name?.toLowerCase());
module.exports=live;
