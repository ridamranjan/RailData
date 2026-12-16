"use strict";

const formRequest = require("./form");
const parseSchedule = require("./parse");

module.exports = async function requestNTES(trainNumber, options) {
    const html = await formRequest({opt:"TrainServiceSchedule",subOpt:"show",trainNo:trainNumber},
        {trainNo:trainNumber},options);
    return parseSchedule(html,trainNumber);
};
