"use strict";

const { ApiError } = require("../../../common/error");

const fields = [
    "stationCategory",
    "platforms",
    "dailyPassengerCount",
    "footOverBridgeCount",
    "subwayCount",
    "atmCount",
    "toiletCount",
    "retiringRoomCount",
    "waitingRoomSeatCount",
    "seatingCapacity",
    "escalatorCount",
    "wheelchairAvailable",
    "enquiryOfficeCount",
    "bookingWindowCount",
    "concourseArea",
    "foodPlazaAvailable",
    "electronicTrainDisplayAvailable",
    "fanCount",
    "liftCount",
    "waterFacilityCount",
    "parkingAvailable",
    "entryCount",
    "exitCount",
    "passengerReservationWindowAvailable",
    "cashCoinSmartCardTicketVendingMachineAvailable"
];

function textField(key,value) {
    if (typeof value !== "string") return null;
    const text = value.trim();
    // eslint-disable-next-line no-control-regex -- Discard fields containing C0 controls or DEL.
    if (!text || /[\x00-\x1f\x7f]/.test(text)) return null;
    if (key === "stationCategory") {
        return /^(?:NSG[1-6]|[HS]G[1-3]|A1|[A-F])(?:\s*\((?:NSG[1-6]|[HS]G[1-3]|A1|[A-F])\))?$/i.test(text) ? text : null;
    }
    // Retain named directions and alphanumeric platforms as well as ranges.
    return /(?:\d|\b(?:UP|DN|DOWN)\b)/i.test(text) && !/^(?:-\d+|0+)$/.test(text) ? text : null;
}

module.exports = function normalize(raw) {
    if (!raw || typeof raw !== "object") throw new ApiError("SERVICE_UNAVAILABLE");
    const data = {};
    for (const key of fields) {
        const value = raw[key];
        if (key === "stationCategory" || key === "platforms") {
            data[key] = textField(key,value);
        } else if (key.endsWith("Available")) {
            data[key] = typeof value === "boolean" ? value : null;
        } else {
            const valid = key === "concourseArea" ? Number.isFinite(value) : Number.isSafeInteger(value);
            data[key] = valid && value >= 0 ? value : null;
        }
    }
    if (Object.values(data).every(value=>value === null)) throw new ApiError("SERVICE_UNAVAILABLE");
    return {success:true,data};
};

module.exports.fields = Object.freeze(fields);
