"use strict";
const fetchData=require("../../../common/fetch");
const {setTimeout:wait}=require("node:timers/promises");
const {ApiError,formatError}=require("../../../common/error");
const { istDate } = require("../../../common/time");

const base="https://www.irctc.co.in/online-charts/";
const fail=code=>{throw new ApiError(code)};
const text=value=>typeof value==="string" ? value.trim() || null : null;
const number=value=>Number.isInteger(value) && value>=0 ? value : null;

async function post(operation,body,signal) {
    let data;
    for (let attempt=0;attempt<2;attempt++) {
        signal.throwIfAborted();
        try {
            data=await fetchData(base+"api/"+operation,{
                method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json",Referer:base},
                body:JSON.stringify(body),signal,responseType:"json",timeoutMs:attempt?15000:8000
            });
            break;
        } catch (error) {
            signal.throwIfAborted();
            const transient=["UPSTREAM_TIMEOUT","UPSTREAM_NETWORK_ERROR"].includes(formatError(error).code) ||
                [408,500,502,503,504].includes(error.status);
            if (attempt || !transient) throw error;
            await wait(250,undefined,{signal});
        }
    }
    if (!data || typeof data!=="object") fail("SERVICE_UNAVAILABLE");
    if (data.error) {
        if (/chart not prepared/i.test(data.error)) fail("CHART_NOT_PREPARED");
        if (/invalid|does not run|not found|not exist/i.test(data.error)) fail("NOT_FOUND");
        fail("SERVICE_UNAVAILABLE");
    }
    return data;
}

function berthDetail(b) {
    return {berthNumber:number(b.berthNo),berthCode:text(b.berthCode),cabin:text(b.cabinCoupeNameNo),
        from:text(b.from),to:text(b.to),enabled:typeof b.enable==="boolean"?b.enable:null,
        segments:Array.isArray(b.bsd)?b.bsd.map(s=>({splitNo:number(s.splitNo),from:text(s.from),
            to:text(s.to),quota:text(s.quota),occupied:typeof s.occupancy==="boolean"?s.occupancy:null})):null};
}

async function read(query,signal) {
    const {trainNo,boardingStation,date,coach}=query;
    const raw=await post("trainComposition",{trainNo,boardingStation,jDate:date},signal);
    if (raw.trainNo!==trainNo || !raw.trainStartDate || !raw.remote || !raw.from ||
        !Array.isArray(raw.cdd) || !raw.cdd.length || raw.cdd.some(c=>!text(c?.classCode)||!text(c.coachName)))
        fail("SERVICE_UNAVAILABLE");
    const chart=query.chart || (raw.chartTwoDate?2:1);
    if (!(chart===2?raw.chartTwoDate:raw.chartOneDate)) fail("CHART_NOT_PREPARED");
    const coaches=raw.cdd.map(c=>({coach:c.coachName,class:c.classCode,
        positionFromEngine:number(c.positionFromEngine),reportedVacantBerths:number(c.vacantBerths)}));
    const selected=coaches.filter(c=>(!query.class || c.class===query.class) && (!coach || coach==="ALL" || c.coach===coach));
    if (!selected.length) fail("NOT_FOUND");
    const classes=[...new Set(selected.map(c=>c.class))];
    const common={trainNo,boardingStation,remoteStation:raw.remote,trainSourceStation:raw.from,jDate:raw.trainStartDate};
    const vacancies=[],details=[],unavailable=[];
    const jobs=classes.map(cls=>({cls}));
    if (coach) for (const c of selected) jobs.push({cls:c.class,name:c.coach});
    async function worker() {
        while (jobs.length) {
            const {cls,name}=jobs.shift();
            try {
                if (name) {
                    const r=await post("coachComposition",{...common,cls,coach:name},signal);
                    if (!Array.isArray(r.bdd) || r.coachName!==name) fail("SERVICE_UNAVAILABLE");
                    details.push({coach:name,class:cls,berths:r.bdd.map(berthDetail)});
                } else {
                    const r=await post("vacantBerth",{...common,cls,chartType:chart},signal);
                    if (!Array.isArray(r.vbd)) fail("SERVICE_UNAVAILABLE");
                    const segments=r.vbd.filter(b=>!coach || coach==="ALL" || b.coachName===coach).map(b=>({
                        coach:text(b.coachName),berthNumber:number(b.berthNumber),berthCode:text(b.berthCode),
                        cabin:text(b.cabinCoupeNo),from:text(b.from),to:text(b.to),splitNo:number(b.splitNo)
                    }));
                    vacancies.push({class:cls,segmentCount:segments.length,segments});
                }
            } catch (error) {
                if (signal.aborted && signal.reason?.name!=="TimeoutError") throw error;
                unavailable.push({class:cls,coach:name??null,section:name?"occupancy":"vacancies"});
            }
        }
    }
    await Promise.all(Array.from({length:Math.min(3,jobs.length)},worker));
    vacancies.sort((a,b)=>classes.indexOf(a.class)-classes.indexOf(b.class));
    details.sort((a,b)=>a.coach.localeCompare(b.coach,"en",{numeric:true}) || a.class.localeCompare(b.class));
    const status=raw.chartStatusResponseDto;
    return {success:true,data:{provider:"IRCTC",trainNo,trainName:text(raw.trainName),date,boardingStation,
        from:raw.from,to:text(raw.to),trainStartDate:raw.trainStartDate,chartingStation:raw.remote,
        chartingDate:text(raw.remoteLocationChartDate),nextChartingStation:text(raw.nextRemote),
        bookingRemote:text(raw.avlRemoteForBooking),destinationStation:text(raw.destinationStation),
        chart,firstChartAt:text(raw.chartOneDate),secondChartAt:text(raw.chartTwoDate),
        chartStatus:text(status?.chartStatus),firstChartFlag:number(status?.chartOneFlag),secondChartFlag:number(status?.chartTwoFlag),
        coachCount:coaches.length,coaches,classes,vacancies,coachDetails:details,partial:!!unavailable.length,unavailable}};
}

module.exports=function createChart(cache,policy=require("./expiry")()) {
    return async function request(trainNo,station,params=new URLSearchParams(),signal) {
        if (!/^\d{5}$/.test(trainNo) || trainNo==="00000") fail("INVALID_TRAIN_NUMBER");
        if (!/^[a-z][a-z0-9]{0,4}$/i.test(station)) fail("INVALID_STATION_CODE");
        for (const key of params.keys())
            if (!["date","class","coach","chart"].includes(key) || params.getAll(key).length!==1) fail("BAD_REQUEST");
        const date=params.get("date")??istDate();
        if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
            new Date(date).toISOString().slice(0,10)!==date) fail("INVALID_DATE");
        for (const key of ["class","coach"]) if (params.has(key) && !/^[a-z0-9]{1,6}$/i.test(params.get(key))) fail("BAD_REQUEST");
        if (params.has("chart") && !["1","2"].includes(params.get("chart"))) fail("BAD_REQUEST");
        const query={trainNo,boardingStation:station.toUpperCase(),date,class:params.get("class")?.toUpperCase(),
            coach:params.get("coach")?.toUpperCase(),chart:Number(params.get("chart"))};
        return cache.get("chart","IRCTC",{...query,schema:2},sharedSignal=>
            read(query,AbortSignal.any([sharedSignal,AbortSignal.timeout(45000)])),signal,policy);
    };
};
