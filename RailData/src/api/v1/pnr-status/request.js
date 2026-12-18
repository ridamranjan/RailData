"use strict";
const {ApiError}=require("../../../common/error");
const indianRailways=require("../../../common/provider/IndianRailways/pnr");
const eRail=require("../../../common/provider/eRail/pnr");
const confirmTkt=require("../../../common/provider/ConfirmTKT/pnr");
const mmt=require("../../../common/provider/MMT/pnr");
const railMitra=require("../../../common/provider/RailMitra/pnr");
const paytm=require("../../../common/provider/PaytmTickets/pnr");
const redBus=require("../../../common/provider/redBus/pnr");
const consensus=require("./consensus");
// Median successful lookup times in ms: 1252, 1254, 1687, 2303, 2890, 3956, 3978.
const sequentialOrder=["ConfirmTKT","MMT","RailMitra","PaytmTickets","eRail","IndianRailways","redBus"];
const fail=code=>{throw new ApiError(code)};
const text=x=>typeof x==="string" && x.trim()?x.trim():null;
const positive=x=>Number.isInteger(+x) && +x>0 && +x<1000?+x:null;

function normalize(raw,pnr,provider) {
    if (raw?.errorMessage) fail(/invalid|not valid|not found|flushed|does not exist/i.test(raw.errorMessage)?"NOT_FOUND":"SERVICE_UNAVAILABLE");
    if (String(raw?.pnrNumber)!==pnr || !Array.isArray(raw.passengerList) || !raw.passengerList.length ||
        !/^\d{5}$/.test(raw.trainNumber)) fail("SERVICE_UNAVAILABLE");
    const passengers=raw.passengerList.map((p,i)=>{
        if (!text(p?.currentStatus)) fail("SERVICE_UNAVAILABLE");
        const position=prefix=>({
            status:text(p[prefix+"Status"]),coach:text(p[prefix+"CoachId"]),
            berthNo:positive(p[prefix+"BerthNo"]),berthType:text(p[prefix+"BerthCode"])
        });
        return {number:positive(p.passengerSerialNumber)??i+1,quota:text(p.passengerQuota),
            booking:position("booking"),current:position("current"),coachPosition:positive(p.passengerCoachPosition)};
    });
    const date=new Date(raw.dateOfJourney??NaN);
    const validDate=Number.isFinite(date.getTime()) && date.getFullYear()>=1900 && date.getFullYear()<=9999;
    const data={provider,trainNo:String(raw.trainNumber),trainName:text(raw.trainName),
        journeyDate:validDate?new Date(date.getTime()+19800000).toISOString().slice(0,10):null,
        from:text(raw.sourceStation),boardingStation:text(raw.boardingPoint),to:text(raw.destinationStation),
        reservationUpto:text(raw.reservationUpto),class:text(raw.journeyClass),chartStatus:text(raw.chartStatus),
        trainCancelStatus:text(raw.trainCancelStatus),passengerCount:passengers.length,passengers};
    if (JSON.stringify(data).includes(pnr)) fail("SERVICE_UNAVAILABLE");
    return {success:true,data};
}

function indianRailwaysResponse(raw,pnr) {
    if (raw?.flag==="NO" || /captcha/i.test(raw?.errorMessage)) fail("CAPTCHA_REJECTED");
    const {data}=normalize(raw,pnr,"IndianRailways");
    const number=value=>value!==null && value!=="" && Number.isFinite(Number(value)) && Number(value)>=0 ? Number(value) : null;
    const position=(value,details,berth)=>({status:value.status,coach:value.coach ?? "",berthNo:number(berth),
        berthCode:value.berthType,details:text(details) ?? [value.status,value.berthNo].filter(Boolean).join("/")});
    const result={
        provider:data.provider, pnr,
        train:{number:data.trainNo,name:data.trainName},
        journey:{
            dateOfJourney:text(raw.dateOfJourney) ?? data.journeyDate,
            class:data.class,quota:text(raw.quota) ?? data.passengers[0].quota,
            source:{code:data.from,name:text(raw.sourceStationName)},
            destination:{code:data.to,name:text(raw.destinationStationName)},
            boardingPoint:{code:data.boardingStation,name:text(raw.boardingPointName)},
            distance:number(raw.distance),arrivalDate:text(raw.arrivalDate)
        },
        chart:{status:data.chartStatus},
        booking:{fare:number(raw.bookingFare ?? raw.fare),ticketFare:number(raw.ticketFare),bookingDate:text(raw.bookingDate)},
        passengers:data.passengers.map(({number:serial,booking,current},i)=>({
            serialNumber:"Passenger "+serial,
            coachPosition:number(raw.passengerList[i].passengerCoachPosition),
            booking:position(booking,raw.passengerList[i].bookingStatusDetails,raw.passengerList[i].bookingBerthNo),
            current:position(current,raw.passengerList[i].currentStatusDetails,raw.passengerList[i].currentBerthNo)
        }))
    };
    const {pnr:requested,...publicFields}=result;
    if (JSON.stringify(publicFields).includes(requested)) fail("SERVICE_UNAVAILABLE");
    return {success:true,data:result};
}

function redBusResponse(raw,pnr) {
    const {data}=normalize(raw,pnr,"redBus");
    return {success:true,data:{
        provider:"redBus", pnrNo:pnr,
        trainNo:data.trainNo, trainName:data.trainName, journeyDate:data.journeyDate,
        from:data.from, to:data.to, boardingPoint:data.boardingStation,
        travelClass:data.class, chartStatus:data.chartStatus,
        passengers:data.passengers.map(p=>({number:p.number,bookingStatus:p.booking.status,
            currentStatus:p.current.status,coach:p.current.coach,berthNo:p.current.berthNo,berthCode:p.current.berthType}))
    }};
}

function eRailResponse(raw,pnr) {
    const upstream=raw?.passengerList;
    if (upstream && !Array.isArray(upstream) && typeof upstream.currentStatusDetails==="string") {
        const booked=String(upstream.bookingStatusDetails ?? "").split(",");
        raw={...raw,passengerList:upstream.currentStatusDetails.split(",").map((currentStatus,i)=>({
            currentStatus,bookingStatus:booked[i]
        }))};
    }
    const {data}=normalize(raw,pnr,"eRail");
    const status=(passenger,index,key)=>text(raw.passengerList[index]?.[key+"StatusDetails"]) ?? passenger[key].status;
    const result={
        provider:"eRail", pnrNumber:pnr, trainNumber:data.trainNo, trainName:data.trainName,
        travelDate:data.journeyDate, journeyClass:data.class, fromCode:data.from,
        toCode:data.to, boardingCode:data.boardingStation, chartStatus:data.chartStatus,
        passengerStatuses:data.passengers.map((p,i)=>({number:i+1,booked:status(p,i,"booking"),
            current:status(p,i,"current")}))
    };
    if (JSON.stringify(result.passengerStatuses).includes(pnr)) fail("SERVICE_UNAVAILABLE");
    return {success:true,data:result};
}

async function body(req) {
    if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase()!=="application/json") fail("BAD_REQUEST");
    if (+req.headers["content-length"]>512) fail("PAYLOAD_TOO_LARGE");
    let input="";
    req.setEncoding("utf8");
    for await (const chunk of req) {
        input+=chunk;
        if (Buffer.byteLength(input)>512) fail("PAYLOAD_TOO_LARGE");
    }
    let value;
    try { value=JSON.parse(input); } catch { fail("BAD_REQUEST"); }
    if (!value || typeof value!=="object" || Array.isArray(value)) fail("BAD_REQUEST");
    return value;
}

module.exports=function createPnr({answerChallenge,openSocket}={}) {
    const latency=new Map();
    const estimate=name=>latency.get(name) ?? Infinity;
    const providers=new Map([
        ["redBus",async (pnr,signal)=>redBusResponse(await redBus(pnr,{signal}),pnr)],
        ["ConfirmTKT",async (pnr,signal)=>confirmTkt(pnr,{signal})],
        ["MMT",async (pnr,signal)=>mmt(pnr,{signal})],
        ["RailMitra",async (pnr,signal)=>railMitra(pnr,{signal})],
        ["PaytmTickets",async (pnr,signal)=>paytm(pnr,{signal})],
        ["eRail",async (pnr,signal)=>eRailResponse(await eRail(pnr,{signal,openSocket}),pnr)]
    ]);
    providers.set("IndianRailways",async (pnr,signal)=>indianRailwaysResponse(await indianRailways(pnr,{signal,answerChallenge}),pnr));

    return async function handle(req,res,signal) {
        res.setHeader("Cache-Control","private, no-store");
        res.setHeader("Referrer-Policy","no-referrer");
        res.setHeader("X-API-Usage","0");
        if (req.method!=="POST") {
            res.setHeader("Allow","POST");
            fail("METHOD_NOT_ALLOWED");
        }
        if (req.url.includes("?") || (req.headers.origin && req.headers.origin!=="http://"+req.headers.host))
            fail("BAD_REQUEST");
        const input=await body(req);
        if (Object.keys(input).some(key=>key!=="pnr")) fail("BAD_REQUEST");
        const {pnr}=input;
        if (typeof pnr!=="string" || !/^[1-9]\d{9}$/.test(pnr)) fail("INVALID_PNR");
        const provider=req.url.split("/").pop();
        const combined=provider==="Consensus";
        if (!combined && provider!=="Sequential" && !providers.has(provider)) fail("NOT_FOUND");
        const sequential=provider==="Sequential";
        const attempts=sequential
            ? [...sequentialOrder].sort((a,b)=>estimate(a)-estimate(b))
            : [provider];
        let failure;
        async function lookup(name) {
            signal.throwIfAborted();
            const start=performance.now();
            const result=await providers.get(name)(pnr,signal);
            signal.throwIfAborted();
            latency.set(name,performance.now()-start);
            return result;
        }
        if (combined) {
            signal.throwIfAborted();
            res.setHeader("X-API-Usage",String(providers.size));
            const results=await Promise.allSettled(sequentialOrder.map(lookup));
            signal.throwIfAborted();
            const rows=results.filter(r=>r.status==="fulfilled").map(r=>r.value.data);
            if (rows.length) return consensus(rows,pnr);
            failure=(results.find(r=>r.reason.code!=="NOT_FOUND") ?? results[0]).reason;
        } else for (const [index,name] of attempts.entries()) {
            if (sequential) res.setHeader("X-API-Usage",String(index+1));
            try {
                const result=await lookup(name);
                if (!sequential) res.setHeader("X-API-Usage","1");
                return result;
            } catch (error) {
                signal.throwIfAborted();
                if (!failure || failure.code==="NOT_FOUND") failure=error;
            }
        }
        if (failure instanceof ApiError && failure.code==="NOT_FOUND") {
            res.setHeader("X-PNR-Result","not-found");
        }
        throw failure;
    };
};
module.exports.normalize=normalize;
module.exports.providers=sequentialOrder;
