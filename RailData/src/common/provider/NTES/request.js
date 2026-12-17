"use strict";

const formRequest = require("./form");
const parseSchedule = require("./parse");

module.exports = async function requestNTES(trainNumber, options) {
    try {
        const html = await formRequest({opt:"TrainServiceSchedule",subOpt:"show",trainNo:trainNumber},
            {trainNo:trainNumber},options);
        return parseSchedule(html,trainNumber);
    } catch (error) {
        if (error.code!=="TRAIN_NOT_FOUND") options?.session?.clear();
        throw error;
    }
};
