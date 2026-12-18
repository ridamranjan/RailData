"use strict";

// Loaded by both Node and the browser pages. IST has a fixed UTC offset.
const RailTime = (() => {
    const offsetMinutes = 5 * 60 + 30;
    const offsetMs = offsetMinutes * 60000;

    // Local wall time without a zone suffix, for display only.
    function istTimestamp(ms) {
        return new Date(ms + offsetMs).toISOString().slice(0, 19);
    }

    function istDate(ms = Date.now(), days = 0) {
        return istTimestamp(ms + days * 86400000).slice(0, 10);
    }

    function istInstant(date, clock = "00:00") {
        return Date.parse(date + "T" + clock + ":00+05:30");
    }

    return { istDate, istInstant, istTimestamp, offsetMinutes };
})();

if (typeof module !== "undefined") module.exports = RailTime;
