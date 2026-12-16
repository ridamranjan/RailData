"use strict";

const fetchData = require("./common/fetch");
const { importDirectory } = require("./api/v1/train-information/database");

async function sync() {
    const entries = await fetchData("https://www.indianrail.gov.in/enquiry/FetchTrainData", {
        responseType: "json", timeoutMs: 30000, redirect: "error"
    });
    console.log("IndianRailways directory entries imported:", importDirectory(entries));
}

sync().catch(error => {
    console.error("Train directory update failed.", error.code ?? error.name);
    process.exitCode = 1;
});
