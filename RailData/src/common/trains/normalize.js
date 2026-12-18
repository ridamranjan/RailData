"use strict";

const { ApiError } = require("../error");
const { runningDays } = require("./running-days");

function check(condition) {
    if (!condition) throw new ApiError("SERVICE_UNAVAILABLE");
}

function minutes(value) {
    check(/^([01]\d|2[0-3]):[0-5]\d$/.test(value));
    return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

function normalize(schedule, trainNumber = schedule?.trainNumber) {
    check(schedule?.trainNumber === trainNumber && /^\d{5}$/.test(trainNumber));
    check(schedule.trainName?.trim() && schedule.stops?.length >= 2);
    const days = runningDays(schedule.runningDays);
    let previousTime = 0;
    let previousDistance = 0;
    const route = schedule.stops.map((stop, index) => {
        const first = index === 0;
        const last = index === schedule.stops.length - 1;
        check(stop.code && stop.name && Number.isInteger(stop.day) && stop.day >= 1);
        check(Number.isFinite(stop.distanceKm) && stop.distanceKm >= previousDistance);
        check(!first || (stop.day === 1 && stop.distanceKm === 0));
        check((stop.arrival == null) === first && (stop.departure == null) === last);
        const arrival = minutes(stop.arrival ?? stop.departure);
        const departure = minutes(stop.departure ?? stop.arrival);
        const halt = (departure - arrival + 1440) % 1440;
        // Some providers label a midnight halt with the departure day.
        // Use the arrival day only when the next stop proves the later day impossible.
        const next = schedule.stops[index + 1];
        const departureDay = departure < arrival && stop.day > 1 && next?.day === stop.day;
        const day = stop.day - Number(departureDay);
        const absolute = (day - 1) * 1440 + arrival;
        check(absolute >= previousTime);
        previousTime = absolute + halt;
        previousDistance = stop.distanceKm;
        const platform = Number(stop.platform);
        return {
            stnCode: stop.code,
            stnName: stop.name.trim().toUpperCase(),
            arrival: stop.arrival ?? "--",
            departure: stop.departure ?? "--",
            halt: halt + " min",
            haltMinutes: halt,
            distance: String(stop.distanceKm),
            day: String(day),
            platform: Number.isInteger(platform) && platform > 0 ? platform : null,
            coordinates: { latitude: stop.latitude ?? null, longitude: stop.longitude ?? null },
            stationNameHindi: stop.stationNameHindi ?? null,
            division: stop.division ?? null,
            daysOfArrival: days === "1111111" ? "DAILY" : (stop.daysOfArrival ?? null),
            directionChangeCount: stop.directionChangeCount ?? null,
        };
    });
    const first = route[0];
    const last = route.at(-1);
    const duration = previousTime - minutes(first.departure);
    check(duration > 0);
    const trainInfo = {
        train_no: trainNumber,
        train_name: schedule.trainName.trim().toUpperCase(),
        from_stn_name: first.stnName,
        from_stn_code: first.stnCode,
        to_stn_name: last.stnName,
        to_stn_code: last.stnCode,
        from_time: first.departure,
        to_time: last.arrival,
        travel_time: Math.floor(duration / 60) + ":" + String(duration % 60).padStart(2, "0") + " hrs",
        running_days: days,
        type: schedule.trainType?.toUpperCase() ?? null,
        train_name_hindi: schedule.trainNameHindi ?? null,
        type_code: schedule.typeCode ?? null,
        total_distance: Number(last.distance),
        destination_day: Number(last.day),
        classes: [...new Set([...(schedule.reservedClasses ?? []), ...(schedule.unreservedClasses ?? [])])],
        pantry_type: schedule.pantryType ?? null,
    };
    return { success: true, data: { trainInfo, route } };
}

// A malformed saved route cannot contribute to consensus or satisfy a sync job.
function parseStoredSchedule(payload, trainNumber) {
    try {
        return normalize(JSON.parse(payload), trainNumber).data;
    } catch (error) {
        if (
            error instanceof SyntaxError ||
            error instanceof TypeError ||
            error.code === "SERVICE_UNAVAILABLE"
        ) {
            return null;
        }
        throw error;
    }
}

module.exports = normalize;
module.exports.parseStoredSchedule = parseStoredSchedule;
