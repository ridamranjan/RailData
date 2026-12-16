"use strict";

const present = value => value != null && (typeof value !== "string" || value.trim() !== "");

// Map iteration preserves provider priority when groups have equal support.
function largestGroup(rows, key) {
    const groups = new Map();
    for (const row of rows) {
        const id = key(row.data);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(row);
    }
    return [...groups.values()].reduce((a, b) => b.length > a.length ? b : a);
}

function indexStops(route) {
    const counts = new Map();
    const stops = new Map();
    for (const stop of route) {
        const code = stop.stnCode;
        const visit = (counts.get(code) ?? 0) + 1;
        counts.set(code, visit);
        stops.set(code + ":" + visit, stop);
    }
    return stops;
}

function fill(target, source, sources, provider) {
    for (const [field, value] of Object.entries(source)) {
        if (!present(target[field]) && present(value)) {
            target[field] = value;
            sources[field] = provider;
        }
    }
}

module.exports = function combine(rows, includeDetails = false) {
    // Keep the timetable and cumulative distances together, including overnight stops.
    const sameRoute = largestGroup(rows, data => JSON.stringify(data.route.map(s => s.stnCode)));
    const [base] = largestGroup(sameRoute, data => data.trainInfo.total_distance);
    const data = structuredClone(base.data);
    const targets = indexStops(data.route);
    const origin = object => Object.fromEntries(Object.entries(object)
        .filter(([, value]) => present(value)).map(([field]) => [field, base.provider]));
    const trainSources = origin(data.trainInfo);
    const stationSources = new Map();
    for (const [key, stop] of targets) {
        const { coordinates, ...fields } = stop;
        stationSources.set(key, { ...origin(fields), ...origin(coordinates ?? {}), position: base.provider });
    }
    const classSources = new Map();
    const conflicts = {};
    for (const row of rows) {
        const { trainInfo, route } = row.data;
        const compatible = route[0]?.stnCode === data.route[0]?.stnCode &&
            route.at(-1)?.stnCode === data.route.at(-1)?.stnCode;
        if (!compatible) continue;
        fill(data.trainInfo, trainInfo, trainSources, row.provider);
        for (const code of trainInfo.classes ?? []) {
            if (present(code) && !classSources.has(code)) {
                classSources.set(code, row.provider);
            }
        }
        for (const [key, stop] of indexStops(route)) {
            const target = targets.get(key);
            if (!target) continue;
            const { coordinates, ...fields } = stop;
            const sources = stationSources.get(key);
            fill(target, fields, sources, row.provider);
            if (coordinates) fill(target.coordinates ??= {}, coordinates, sources, row.provider);
        }
    }
    data.trainInfo.classes = [...classSources.keys()];
    for (const field of Object.keys(data.trainInfo)) {
        const values = rows.map(r => [r.provider, r.data.trainInfo[field]])
            .filter(([, v]) => present(v) && (!Array.isArray(v) || v.length));
        if (new Set(values.map(([, v]) => JSON.stringify(v))).size > 1) {
            conflicts[field] = Object.fromEntries(values);
        }
    }
    return {
        success: true, data,
        comparison: {
            baseProvider: base.provider,
            sources: rows.map(({ provider, fetchedAt }) => ({ provider, fetchedAt })),
            conflicts,
            ...(includeDetails && {
                records: Object.fromEntries(rows.map(row => [row.provider, row.data])),
                selected: {
                    trainInfo: { ...trainSources, classes: Object.fromEntries(classSources), stops: base.provider },
                    route: [...stationSources.values()]
                }
            })
        }
    };
};
