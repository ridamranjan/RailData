"use strict";

const fetchData = require("../common/fetch");
const {importDirectory,syncCandidates} = require("../common/trains/database");
const schedule = require("../api/v1/train-information/request");
const {formatError} = require("../common/error");
const ntesEnabled = require("../common/ntes-enabled");
const providers = ["RailYatri", ...ntesEnabled ? ["NTES"] : [], "ConfirmTKT", "eRail"];
const workerCount = 4;

async function populate(number,databaseFile) {
    for (const provider of providers) {
        try {
            await schedule.fetchSchedule(number,provider,{databaseFile,timeoutMs:12000});
            return true;
        } catch (error) {
            if (formatError(error).status===500) throw error;
        }
    }
    return false;
}

async function enrich(progress=()=>{},databaseFile) {
    const numbers=syncCandidates(databaseFile);
    const retry=[];
    const total=numbers.length;
    let done=0,failed=0;
    progress(done,total,failed);
    async function pass(queue,final=false) {
        let cursor=0;
        async function worker() {
            while (cursor<queue.length) {
                const number=queue[cursor++];
                if (await populate(number,databaseFile)) done++;
                else if (final) failed++;
                else {
                    retry.push(number);
                    continue;
                }
                if ((done+failed)%10===0) progress(done,total,failed);
                if ((done+failed)%250===0) console.log("Train directory",done,"updated,",failed,"failed of",total);
            }
        }
        const workers=Array.from({length:Math.min(workerCount,queue.length)},()=>worker().catch(error=>{
            cursor=queue.length;
            throw error;
        }));
        const results=await Promise.allSettled(workers);
        progress(done,total,failed);
        const failure=results.find(result=>result.status==="rejected");
        if (failure) throw failure.reason;
    }
    await pass(numbers);
    if (retry.length) {
        await new Promise(resolve=>setTimeout(resolve,1000));
        const missing=new Set(syncCandidates(databaseFile));
        const pending=retry.filter(number=>missing.has(number));
        done+=retry.length-pending.length;
        await pass(pending,true);
    }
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

module.exports={sync,enrich,workerCount};
if (require.main===module) require("../refresh").cli("trains").catch(error=>{console.error(error.message);process.exitCode=1;});
