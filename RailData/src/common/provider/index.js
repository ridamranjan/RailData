"use strict";

const providers = new Map([
    ["IndianRailways", require("./IndianRailways/request")],
    ...require("../ntes-enabled") ? [["NTES", require("./NTES/request")]] : [],
    ["RailYatri", require("./RailYatri/request")],
    ["ConfirmTKT", require("./ConfirmTKT/request")],
    ["eRail", require("./eRail/request")]
]);

module.exports = providers;
