"use strict";

const {setTimeout: wait} = require("node:timers/promises");
const {formatError} = require("../common/error");
const {codes} = require("../common/stations/database");
const timetable = require("../api/v1/station-timetable/request");
const {today,cli} = require("../refresh");
const ntesEnabled = require("../common/ntes-enabled");
const defaultProvider = ntesEnabled ? "NTES" : "RailTribe";

async function sync(progress=()=>{}, date=today(), {
    directoryFile, databaseFile, lookup=timetable, delay=wait,
    provider=defaultProvider
}={}) {
    const stations = codes(directoryFile);
    const total = stations.length;
    if (!total) throw new Error("Station directory empty. Run npm run sync:amenities first.");
    let done=0, failed=0, cursor=0;
    const report=()=>progress(done,total,failed);
    report();
    async function worker() {
        while (cursor<total) {
            const station=stations[cursor++];
            for (let attempt=0; attempt<2; attempt++) {
                try {
                    await lookup(station,{provider,date,databaseFile});
                    done++;
                    break;
                } catch (error) {
                    const {status}=formatError(error);
                    if (status===500 || error.code==="INVALID_DATE") throw error;
                    if ((status<500 && status!==429) || attempt===1) {
                        failed++;
                        break;
                    }
                    await delay(2000);
                }
            }
            if ((done+failed)%5===0) report();
            if ((done+failed)%500===0) console.log("Timetable",date,done,"saved,",failed,"failed of",total);
            if (provider==="RailTribe" && cursor<total) await delay(500);
        }
    }
    // Stop assigning new work on a fatal error and drain outstanding lookups.
    const workers=Array.from({length:provider==="RailTribe"?1:3},()=>worker().catch(error=>{
        cursor=total;
        throw error;
    }));
    const results=await Promise.allSettled(workers);
    report();
    const failure=results.find(result=>result.status==="rejected");
    if (failure) throw failure.reason;
    console.log("Timetable",date,done,"saved,",failed,"failed of",total);
    return {done,total,failed};
}

module.exports={sync,defaultProvider};
if (require.main===module) cli("timetable").catch(error=>{
    console.error(error.message);
    process.exitCode=1;
});
