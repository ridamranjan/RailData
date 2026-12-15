"use strict";

const trainFields = [
    "train_no", "train_name", "from_stn_name", "from_stn_code", "to_stn_name",
    "to_stn_code", "from_time", "to_time", "travel_time", "running_days", "type",
    "train_name_hindi", "type_code", "total_distance", "destination_day", "classes", "pantry_type"
];
const stopFields = [
    "stnCode", "stnName", "arrival", "departure", "halt", "haltMinutes", "distance",
    "day", "platform", "coordinates", "stationNameHindi", "division", "daysOfArrival",
    "directionChangeCount"
];

function pick(record, fields) {
    return Object.fromEntries(fields.filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]]));
}

module.exports = function publicResponse({ data }) {
    const trainInfo = pick(data.trainInfo, trainFields);
    const route = data.route.map(stop => {
        const result = pick(stop, stopFields);
        if (stop.coordinates) result.coordinates = pick(stop.coordinates, ["latitude", "longitude"]);
        return result;
    });
    return { success: true, data: { trainInfo, route } };
};
