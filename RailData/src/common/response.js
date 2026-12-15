"use strict";

const { formatError } = require("./error");

// Endpoints supply their own JSON data and use the returned status for HTTP.
function successResponse(data = null, status = 200) {
    if (!Number.isInteger(status) || status < 200 || status > 299 ||
        status === 204 || status === 205) {
        throw new RangeError("Expected a 2xx status that allows a response body");
    }

    return { success: true, status, data };
}

function errorResponse(error) {
    const { status, code, message } = formatError(error);
    return { success: false, status, error: { code, message } };
}

module.exports = { successResponse, errorResponse };
