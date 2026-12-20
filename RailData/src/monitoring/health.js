"use strict";
const { istDate } = require("../common/time");

const { pages } = require("../docs");
const trains = require("../api/v1/train-information/request").providers;
const stations = require("../api/v1/station-timetable/request").providers;
const pnrProviders = require("../api/v1/pnr-status/request").providers;

const { routes } = require("../server/registry");

function catalog(now = Date.now()) {
    const dateAgo = days => istDate(now, -days);
    const checks = [],
        planned = [];
    for (const page of pages.values()) {
        if (page.badge === "Planned") planned.push(page.title);
    }
    for (const { slug, title, method, sample } of routes) {
        if (slug === "pnr-status") {
            for (const provider of [...pnrProviders, "Sequential", "Consensus"]) {
                checks.push({
                    slug,
                    title,
                    type: provider,
                    path: "/api/v1/pnr-status/request/" + provider,
                    method: "POST",
                    body: { pnr: "1234567890" },
                });
            }
            continue;
        }
        if (method !== "GET") continue;
        const add = (type, suffix, daysAgo) => {
            const path = "/api/v1/" + slug + suffix + (daysAgo ? "?date=" + dateAgo(daysAgo) : "");
            checks.push({ slug, title, type, path, daysAgo });
        };
        // Use a recent, completed run of the daily Mumbai Rajdhani.
        if (slug === "train-history") {
            add("Default", "/12952", 3);
        } else if (slug === "coach-layout") {
            add("Seat map", sample);
            for (const name of require("../api/v1/coach-layout/live").providers)
                add(
                    "Live · " + name,
                    "/request/" + name + (name === "NTES" ? "/12345" : "/12010"),
                    name === "NTES" ? 1 : undefined,
                );
        } else if (slug === "live-train-status") {
            for (const provider of [
                ...require("../api/v1/live-train-status/request").providers,
                "Sequential",
                "Consensus",
            ])
                add(provider, "/request/" + provider + "/12345", provider === "RailYatri" ? 1 : undefined);
        } else if (slug === "train-fare" || slug === "seat-availability") {
            for (const provider of ["IndianRailways", "ConfirmTKT", "ixigo"])
                add("Live · " + provider, "/request/" + provider + sample);
        } else if (sample !== undefined) add("Default", sample);
        else {
            const board = slug === "station-timetable";
            if (!board) add("Saved Consensus", "/database/Consensus/12345");
            const providers = board ? stations : trains;
            for (const name of [...providers, board ? "Sequential" : "Seqential", "Consensus"]) {
                add(
                    providers.includes(name) ? "Live · " + name : name,
                    "/request/" + name + (board ? "/ST" : "/12345"),
                );
            }
        }
    }
    return { checks, planned };
}
module.exports = catalog;
