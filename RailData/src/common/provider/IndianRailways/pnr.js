"use strict";

const enquiry = require("./enquiry");

module.exports = function requestPnr(pnr, options) {
    return enquiry(null, "PNR/PnrEnquiry.html?locale=e",
        () => ({inputPage: "PNR", inputPnrNo: pnr}), options);
};
