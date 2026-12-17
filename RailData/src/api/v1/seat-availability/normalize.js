"use strict";
const confirm=require("../../../common/provider/ConfirmTKT/reservation");

function entry(row) {
    const rawStatus=row.status;
    const text=rawStatus.toUpperCase().replace(/\s+/g," ").trim();
    const current=text.split("/").at(-1).trim();
    const closed=/^(?:NOT AVAILABLE|NOT AVBL|REGRET|TRAIN CANCELLED|CANCELLED|CHART PREPARED|BOOKING CLOSED|NOT BOOKED|NO MORE BOOKING|TRAIN DEPARTED)\b/.test(text);
    const match=/^(?:[A-Z]*WL|RAC|AVAILABLE|AVBL|AVL|CURR_AVBL)[ -]*(\d+)?$/.exec(current);
    let status="UNKNOWN",availabilityText=rawStatus,canBook=false;
    if (closed) {
        if (text.startsWith("REGRET")) status="REGRET";
        else if (text.includes("CANCELLED")) status="CANCELLED";
        else if (text.startsWith("NOT ")) status="NOT_AVAILABLE";
        else status="BOOKING_CLOSED";
        if (text==="NOT AVAILABLE" || text==="NOT AVBL") availabilityText="Not Available";
    } else if (match) {
        const label=current.includes("WL")?"WL":current.startsWith("RAC")?"RAC":"Available";
        status=label==="WL"?"WAITLIST":label.toUpperCase();
        availabilityText=label+(match[1]?" "+Number(match[1]):"");
        canBook=!match[1] || Number(match[1])>0;
    }
    const pct=row.predictionPercentage;
    const predictionPercentage=closed?0:Number.isFinite(pct) && pct>=0 && pct<=100?pct:null;
    const prediction=closed?"No More Booking":typeof row.prediction==="string" && row.prediction.trim()
        ?row.prediction.trim():predictionPercentage===null?null:predictionPercentage+"% Chance";
    return {date:row.date,status,availabilityText,rawStatus,
        prediction,predictionPercentage,canBook};
}

function attachPrediction(row,source,provider) {
    if (!source.prediction || !source.canBook || row.status!==source.status) return;
    row.prediction=source.prediction;
    row.predictionPercentage=source.predictionPercentage;
    row.predictionProvider=provider;
    row.predictionFor=source.availabilityText;
    row.predictionExactMatch=row.availabilityText===source.availabilityText;
}

async function normalize(result,provider,query,signal,cache) {
    const rows=result.data.availability.map(entry);
    const needsOdds=row=>row.canBook && ["WAITLIST","RAC"].includes(row.status) && /\d$/.test(row.availabilityText);
    if (provider==="confirmtkt" || provider==="ixigo") {
        for (const row of rows) attachPrediction(row,row,provider==="confirmtkt"?"ConfirmTKT":"ixigo");
    }
    if (provider==="indianrailways" && ["GN","TQ"].includes(query.quota) && rows.some(needsOdds)) {
        // Supplement predictions only. The official calendar determines every booking status.
        try {
            const calendar=await confirm.calendar(query,{signal,cache,timeoutMs:3500},result.data.trainName);
            const byDate=new Map(calendar.data.availability.map(day=>{
                const item=entry(day);
                return [item.date,item];
            }));
            for (const row of rows.filter(needsOdds)) {
                const other=byDate.get(row.date);
                if (other && needsOdds(other)) attachPrediction(row,other,"ConfirmTKT");
            }
        } catch {
            signal?.throwIfAborted();
        }
    }
    return {...result,data:{...result.data,availability:rows}};
}

module.exports={normalize,entry};
