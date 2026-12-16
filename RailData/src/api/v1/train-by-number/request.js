"use strict";

const schedules = require("../train-information/request");
const { ApiError } = require("../../../common/error");
const days = ["MON","TUE","WED","THU","FRI","SAT","SUN"];

// Keep complete schedules in shared storage and project only the public summary.
function summary({ data }) {
    const info = data.trainInfo;
    const trains = [{
        trainNo: info.train_no,
        trainName: info.train_name ?? null,
        daysOfRun: days.filter((_,i)=>info.running_days?.[i] === "1").join(", ") || null,
        trainType: info.type ?? null
    }];
    return { success: true, data: { query: info.train_no, count: trains.length, trains } };
}

function requireProvider({ provider = "NTES" } = {}) {
    if (!schedules.providers.some(name => name.toLowerCase() === String(provider).toLowerCase())) {
        throw new ApiError("BAD_REQUEST");
    }
}

async function request(trainNumber, options) {
    requireProvider(options);
    return summary(await schedules(trainNumber, options));
}

module.exports = request;
module.exports.readStored = (trainNumber, options) => {
    requireProvider(options);
    return summary(schedules.readStored(trainNumber, options));
};
module.exports.providers = schedules.providers;
