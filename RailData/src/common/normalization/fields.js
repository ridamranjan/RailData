"use strict";

const upper = value =>
    typeof value === "string" ? value.trim().replace(/\s+/g, " ").toUpperCase() || null : null;
const numeric = value => (/^\d+(\.\d+)?$/.test(value) && Number.isFinite(+value) ? +value : null);
const months = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");

function date(value) {
    let iso = value;
    const parts = /^(\d{1,2})[-/](\d\d|[A-Za-z]{3})[-/](\d{4})$/.exec(value);
    if (parts) {
        const [, day, month, year] = parts;
        const m = Number(month) || months.indexOf(upper(month)) + 1;
        iso = year + "-" + String(m).padStart(2, "0") + "-" + day.padStart(2, "0");
    }
    return /^\d{4}-\d\d-\d\d$/.test(iso) &&
        Number.isFinite(Date.parse(iso)) &&
        new Date(iso).toISOString().slice(0, 10) === iso
        ? iso
        : null;
}

function pair(lat, lon) {
    const latitude = numeric(lat),
        longitude = numeric(lon);
    return latitude >= 6 && latitude <= 38 && longitude >= 67 && longitude <= 98
        ? { latitude, longitude }
        : null;
}

module.exports = { upper, numeric, date, pair };
