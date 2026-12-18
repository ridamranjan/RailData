"use strict";

const { ApiError } = require("../error");

function searchLimit(count = 10) {
    if (!/^(?:[1-9]\d?|100)$/.test(String(count))) throw new ApiError("BAD_REQUEST");
    return Number(count);
}

function searchInput(input, count) {
    // eslint-disable-next-line no-control-regex -- Reject C0 controls and DEL before collapsing whitespace.
    if (typeof input !== "string" || /[\x00-\x1f\x7f]/.test(input)) throw new ApiError("BAD_REQUEST");
    const limit = searchLimit(count);
    const query = input.trim().replace(/\s+/g, " ");
    if (!query || query.length > 160) throw new ApiError("BAD_REQUEST");
    return { query, limit };
}

module.exports = { searchInput, searchLimit };
