"use strict";

const { ApiError } = require("../error");
const providers = [...require("../provider").keys()];
const { weekdays } = require("./running-days");

function providerKey(provider, stored = false) {
    if (provider == null) return undefined;
    const requested = provider.toLowerCase();
    if (!stored && requested === "seqential") return undefined;
    const key = providers.find(name => name.toLowerCase() === requested);
    if (!key) throw new ApiError("BAD_REQUEST");
    return key;
}

function project(match, key, extended = false) {
    const rows = key
        ? [match.schedules.get(key)].filter(Boolean)
        : [...match.schedules.values()].sort((a, b) =>
              b.schedule_fetched_at.localeCompare(a.schedule_fetched_at),
          );
    // Consensus takes precedence, with missing fields filled from the newest schedule.
    if (!key && match.consensus) rows.unshift(match.consensus);
    const field = name => rows.find(row => row[name] != null)?.[name] ?? null;
    const mask = field("running_days");
    const train = {
        trainNo: match.trainNo,
        trainName:
            match.aliases.get(key) ??
            match.aliases.get("IndianRailways") ??
            match.aliases.values().next().value,
        daysOfRun: weekdays(mask).join(", ") || null,
        trainType: field("train_type"),
    };
    if (!extended) return train;
    if (mask === "1111111") train.daysOfRun = "DAILY";
    return {
        ...train,
        sourceDeparture: field("source_departure"),
        travelMinutes: field("travel_minutes"),
        scheduleFetchedAt: field("schedule_fetched_at"),
    };
}

module.exports = { providers, providerKey, project };
