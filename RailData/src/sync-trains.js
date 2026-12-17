"use strict";

const fetchData = require("./common/fetch");
const {importDirectory,syncCandidates} = require("./common/trains/database");
const schedule = require("./api/v1/train-information/request");
const {formatError} = require("./common/error");

async function populate(number,databaseFile) {
    for (const provider of ["RailYatri","NTES","ConfirmTKT"]) {
        try {
            // The shared schedule writer also persists directory fields in the same transaction.
            const {data:{trainInfo:info}}=await schedule(number,{provider,databaseFile});
            if (info.running_days && info.type && info.from_time && info.travel_time) return true;
        } catch (error) {
            if (formatError(error).status===500) throw error;
        }
    }
    return false;
}

async function enrich(progress=()=>{},databaseFile) {
    const numbers=syncCandidates(databaseFile);
    const total=numbers.length;
    let cursor=0,done=0,failed=0;
    progress(done,total,failed);
    async function worker() {
        while (cursor<total) {
            const number=numbers[cursor++];
            if (await populate(number,databaseFile)) done++;
            else failed++;
            if ((done+failed)%10===0) progress(done,total,failed);
            if ((done+failed)%250===0) console.log("Train directory",done,"updated,",failed,"failed of",total);
        }
    }
    const workers=Array.from({length:3},()=>worker().catch(error=>{
        cursor=total;
        throw error;
    }));
    const results=await Promise.allSettled(workers);
    progress(done,total,failed);
    const failure=results.find(result=>result.status==="rejected");
    if (failure) throw failure.reason;
    console.log("Train directory",done,"updated,",failed,"failed of",total);
    return {done,total,failed};
}

async function sync(progress=()=>{},databaseFile) {
    progress(0,1);
    const entries = await fetchData("https://www.indianrail.gov.in/enquiry/FetchTrainData", {
        responseType:"json", timeoutMs:30000, redirect:"error"
    });
    importDirectory(entries,databaseFile);
    return enrich(progress,databaseFile);
}

module.exports={sync,enrich};
if (require.main===module) require("./refresh").cli("trains").catch(error=>{console.error(error.message);process.exitCode=1;});
