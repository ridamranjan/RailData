"use strict";
const { offsetMinutes } = require("../../../common/time");

const response=require("./response");
const {ApiError}=require("../../../common/error");

function code(value) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,4}$/.test(value)) throw new ApiError("INVALID_STATION_CODE");
    return value.toUpperCase();
}

// Resolve clock-only NTES reports relative to the snapshot, including midnight.
function inWindow(train,fetched,now,duration) {
    const stamp=train.departure?.at ?? train.arrival?.at;
    if (Number.isFinite(stamp)) return stamp>=now && stamp<=now+duration*60000;
    const clock=train.departure?.time || train.arrival?.time;
    if (!clock) return false;
    const [h,m]=clock.split(":").map(Number);
    const origin=Math.floor(fetched/60000);
    const offset=(h*60+m-(origin+offsetMinutes)%1440+1440)%1440;
    const ahead=origin+offset-Math.floor(now/60000);
    return offset<=480 && ahead>=0 && ahead<=duration;
}

module.exports=async function request(input,{params=new URLSearchParams(),read,databaseFile,now=Date.now}) {
    for (const key of params.keys()) {
        if (!["hours","minutes","to"].includes(key) || params.getAll(key).length!==1) throw new ApiError("BAD_REQUEST");
    }
    const station=code(input);
    const to=params.has("to") ? code(params.get("to")) : null;
    const h=params.get("hours") ?? "8";
    const m=params.get("minutes") ?? "0";
    const hours=Number(h),minutes=Number(m),duration=hours*60+minutes;
    if (station===to || !/^[1-8]$/.test(h) || !/^[0-5]?\d$/.test(m) || duration<60 || duration>480)
        throw new ApiError("BAD_REQUEST");
    const {data,fetched}=await read(station,to);
    const at=now();
    const trains=duration===480 && data.provider!=="RailTribe" ? data.trains : data.trains.filter(t=>inWindow(t,fetched,at,duration));
    return response(data,trains,hours,minutes,databaseFile);
};
