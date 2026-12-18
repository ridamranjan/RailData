"use strict";
const { istDate } = require("../../../common/time");
const {ApiError}=require("../../../common/error");

function vote(values) {
    const counts=new Map();
    for (const value of values) {
        if (value!=null && value!=="") counts.set(value,(counts.get(value) ?? 0)+1);
    }
    const best=Math.max(...counts.values());
    const winners=[...counts.keys()].filter(value=>counts.get(value)===best);
    return winners.length===1 ? winners[0] : null;
}

function dateOf(value) {
    if (!value) return null;
    const numeric=/^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(value);
    if (numeric) return numeric[3]+"-"+numeric[2]+"-"+numeric[1];
    const iso=/^\d{4}-\d{2}-\d{2}/.exec(value);
    if (iso) return iso[0];
    const date=Date.parse(value+" GMT+0530");
    return Number.isFinite(date) ? istDate(date) : null;
}

function booking(d) {
    const passengers=d.passengers ?? d.passengerStatus ?? d.passengerStatuses ?? d.travellers;
    const trainNo=d.trainNo ?? d.trainNumber ?? d.train?.number;
    const chart=d.chart?.status ?? d.chartStatus;
    return {
        provider:d.provider,key:trainNo+"/"+passengers.length,passengers,trainNo,
        trainName:(d.trainName ?? d.train?.name)?.toUpperCase(),
        journeyDate:dateOf(d.journeyDate ?? d.doj ?? d.travelDate ?? d.journey?.dateOfJourney ?? d.trip?.departure),
        class:d.travelClass ?? d.journeyClass ?? d.journey?.class ?? d.trip?.travelClass,
        from:d.from ?? d.fromCode ?? d.journey?.source.code,
        boardingStation:d.boardingPoint ?? d.boardingCode ?? d.boardingStation?.code ??
            d.journey?.boardingPoint.code ?? d.trip?.boarding.code,
        to:d.to ?? d.toCode ?? d.reservationUpto?.code ?? d.journey?.destination.code ?? d.trip?.destination.code,
        chartStatus:chart?.toUpperCase() ?? (d.chartPrepared==null ? null :
            d.chartPrepared ? "CHART PREPARED" : "CHART NOT PREPARED")
    };
}

function position(p,kind) {
    const current=kind==="current";
    const detail=p[kind];
    const raw=detail?.status ?? p[kind+"Status"] ?? (current ? p.current : p.booked);
    const parts=raw?.trim().toUpperCase().split(/\s*\/\s*/);
    let status=parts?.[0];
    if (status==="CONFIRM" || status==="CONFIRMED") status="CNF";
    const assigned=status==="CNF" && /^[A-Z]+\d+$/.test(parts[1]);
    const berth=detail?.berthNo ?? p[kind+"Berth"] ?? (current ? p.berthNo : null) ??
        (assigned ? parts[2] : parts?.[1]);
    return {status,coach:detail?.coach || (current && p.coach) || (assigned ? parts[1] : null),
        berthNo:Number.isInteger(+berth) && +berth>0 ? +berth : null,
        berthType:detail?.berthCode ?? (current ? p.berthCode : null) ?? (assigned ? parts[3] : null)};
}

function combinePosition(passengers,kind) {
    const positions=passengers.map(p=>position(p,kind)).filter(p=>p.status);
    const statuses=positions.map(p=>p.status);
    const status=vote(statuses);
    const matching=positions.filter(p=>p.status===status);
    const coach=vote(matching.map(p=>p.coach));
    const seats=matching.filter(p=>!p.coach || p.coach===coach);
    const berthNo=vote(seats.map(p=>p.berthNo));
    const berthType=vote(seats.filter(p=>p.berthNo===berthNo).map(p=>p.berthType));
    return {status,coach,berthNo,berthType,disputed:new Set(statuses).size>1};
}

module.exports=function consensus(results,pnr) {
    const rows=results.map(booking);
    const key=vote(rows.map(row=>row.key));
    if (!key) throw new ApiError("CONFLICT");
    const group=rows.filter(row=>row.key===key);
    const date=vote(group.map(row=>row.journeyDate));
    if (!date && group.some(row=>row.journeyDate)) throw new ApiError("CONFLICT");
    const sources=group.filter(row=>!row.journeyDate || row.journeyDate===date);
    const data={provider:"Consensus",pnr,providers:sources.map(row=>row.provider),
        trainNo:sources[0].trainNo,journeyDate:date};
    for (const field of ["trainName","class","from","boardingStation","to","chartStatus"]) {
        data[field]=vote(sources.map(row=>row[field]));
    }
    data.passengers=sources[0].passengers.map((_,index)=>{
        const passengers=sources.map(row=>row.passengers[index]);
        return {number:index+1,booking:combinePosition(passengers,"booking"),
            current:combinePosition(passengers,"current")};
    });
    return {success:true,data};
};
