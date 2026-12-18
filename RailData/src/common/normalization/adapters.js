"use strict";

const consensus = require("../../api/v1/pnr-status/consensus");
const { numeric } = require("./fields");

function schedule({ trainInfo: t, route }) {
    const duration = /^(\d+):(\d\d) hrs$/.exec(t.travel_time);
    return {
        trainNo: t.train_no,
        trainName: t.train_name,
        trainType: t.type,
        trainNameHindi: t.train_name_hindi,
        from: t.from_stn_code,
        fromName: t.from_stn_name,
        to: t.to_stn_code,
        toName: t.to_stn_name,
        departure: t.from_time,
        arrival: t.to_time,
        runningDays: t.running_days,
        classes: t.classes,
        travelMinutes: duration ? Number(duration[1]) * 60 + Number(duration[2]) : null,
        distanceKm: numeric(t.total_distance),
        destinationDay: numeric(t.destination_day),
        typeCode: t.type_code,
        pantryType: t.pantry_type,
        route: route.map(({ stnCode, stnName, distance, day, halt, ...stop }) => ({
            ...stop,
            stationCode: stnCode,
            stationName: stnName,
            distanceKm: numeric(distance),
            day: numeric(day),
            arrival: stop.arrival === "--" ? null : stop.arrival,
            departure: stop.departure === "--" ? null : stop.departure,
        })),
    };
}

function live(data) {
    if (!data.timeline) return data;
    const { timeline, date, statusNote, lastUpdate, ...rest } = data;
    const route = timeline.map(({ type, status, arrival, departure, ...stop }) => {
        const row = { ...stop, isHalt: type === "stoppage", position: status };
        for (const [key, event] of [
            ["Arrival", arrival],
            ["Departure", departure],
        ]) {
            for (const field of ["scheduled", "actual", "estimated"]) {
                row[field + key] = event?.[field]?.match(/^([01]\d|2[0-3]):[0-5]\d\b/)?.[0] ?? null;
            }
            const delay = /^(-?)(\d+):(\d\d)$/.exec(event?.delay);
            row[key.toLowerCase() + "Delay"] =
                event?.delay === "On Time"
                    ? 0
                    : delay
                      ? (delay[1] ? -1 : 1) * (60 * Number(delay[2]) + Number(delay[3]))
                      : null;
        }
        return row;
    });
    const status = rest.progress?.journeyStatus;
    return {
        ...rest,
        provider: "NTES",
        journeyDate: date,
        status,
        message: statusNote,
        updatedAt: lastUpdate,
        route,
        currentStation: route.find(s => s.position === "current") ?? null,
        nextStop: ["completed", "cancelled"].includes(status)
            ? null
            : (route.find(s => s.position === "upcoming" && s.isHalt) ?? null),
        intermediateCount: route.filter(s => !s.isHalt).length,
    };
}

function booking(data) {
    // Use the existing provider mappings without persisting booking identifiers.
    const result = data.provider === "Consensus" ? data : consensus([data], null).data;
    const { pnr, ...fields } = result;
    function position(value) {
        const queued = /^(RAC|[A-Z]*WL)$/.test(value.status) && !value.coach;
        return {
            ...value,
            queuePosition: queued ? value.berthNo : null,
            berthNo: queued ? null : value.berthNo,
        };
    }
    const passengers = fields.passengers.map(p => ({
        ...p,
        booking: position(p.booking),
        current: position(p.current),
    }));
    return { ...fields, provider: data.provider, passengerCount: passengers.length, passengers };
}

function fare(data) {
    const keys = [
        "baseFare",
        "reservationCharge",
        "superfastCharge",
        "fuelAmount",
        "totalConcession",
        "tatkalFare",
        "goodsServiceTax",
        "otherCharge",
        "cateringCharge",
        "dynamicFare",
        "wpServiceTax",
    ];
    const breakdown = Object.fromEntries(keys.map(key => [key, data.breakdown?.[key] ?? null]));
    return { provider: "IndianRailways", fareType: null, distanceKm: null, ...data, breakdown };
}

function formation(data) {
    if (data.sections) return { ...data, sectionCount: data.sections.length };
    const { sequence, coachPosition, coaches, ...fields } = data;
    const rows = sequence ?? coachPosition ?? coaches ?? [];
    return {
        ...fields,
        coachCount: rows.length,
        coaches: rows.map((item, index) => ({
            position: index + 1,
            number: typeof item === "string" ? item : item.number,
            providerPosition: numeric(item.position),
            coachClass: item.coachClass ?? null,
            type: item.type ?? null,
            seatMap: item.seatMap ?? null,
        })),
    };
}

module.exports = function adapt(endpoint, data, stationCode) {
    if (endpoint === "train-information") return schedule(data);
    if (endpoint === "live-train-status") return live(data);
    if (endpoint === "pnr-status") return booking(data);
    if (endpoint === "station-amenities") return { ...data, stationCode };
    if (endpoint === "coach-layout") return formation(data);
    if (endpoint === "train-fare") return fare(data);
    if (endpoint === "seat-availability") return { provider: "IndianRailways", ...data };
    return data;
};
