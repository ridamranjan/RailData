"use strict";

// Schedule masks start on Monday. Boarding after midnight shifts the applicable weekday.
const week = Object.freeze(["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]);

function runningDays(value) {
    if (!value) return null;
    const text = String(value).trim().toUpperCase();
    if (/^[01]{7}$/.test(text)) return text;
    if (text === "DAILY") return "1111111";
    const days = text.split(/[\s,]+/).map(day => day.slice(0, 3));
    if (!days.every(day => week.includes(day))) return null;
    return week.map(day => (days.includes(day) ? "1" : "0")).join("");
}

function weekdays(mask, offset = 0) {
    return week.filter((_, index) => mask?.[(index + 7 - (offset % 7)) % 7] === "1");
}

module.exports = { week, runningDays, weekdays };
