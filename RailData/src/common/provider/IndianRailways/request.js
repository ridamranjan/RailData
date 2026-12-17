"use strict";

const enquiry = require("./enquiry");
const parse = require("./parse");

module.exports = async function requestIndianRailways(trainNumber, options) {
    const data = await enquiry(trainNumber, "SCHEDULE/TrainSchedule.html?locale=e",
        () => ({inputPage:"TRAIN_SCHEDULE"}), options);
    return parse(data, trainNumber);
};
