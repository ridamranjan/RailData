"use strict";

const fetchData = require("./common/fetch");
const { importDirectory } = require("./common/trains/database");

async function sync() {
    const entries = await fetchData("https://www.indianrail.gov.in/enquiry/FetchTrainData", {
        responseType: "json", timeoutMs: 30000, redirect: "error"
    });
    console.log("IndianRailways directory entries imported:", importDirectory(entries));
}

module.exports={sync};
if (require.main===module) require("./refresh").cli("trains").catch(error=>{console.error(error.message);process.exitCode=1;});
