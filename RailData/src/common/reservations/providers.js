"use strict";

const { ApiError } = require("../error");
const { fare } = require("../provider/IndianRailways/fare");
const { availability } = require("../provider/IndianRailways/availability");

const adapters = new Map([
    ["indianrailways", { fare, availability }],
    ["confirmtkt", require("../provider/ConfirmTKT/reservation")],
    ["ixigo", require("../provider/ixigo/reservation")],
]);

module.exports = function reservationProvider(name) {
    const provider = (name ?? "IndianRailways").toLowerCase();
    const adapter = adapters.get(provider);
    if (!adapter) throw new ApiError("NOT_FOUND");
    return { provider, adapter };
};
