"use strict";

const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const coachLayout = require("../api/v1/coach-layout/request");
const byCategory = require("../api/v1/trains-by-category/request");
const docs = require("../docs");
const { modes } = require("./registry");

const portal = require("./portal");
const assets = new Map([
    ["/rail-atlas/app.js", ["rail-atlas/app.js", "text/javascript"]],
    ["/rail-atlas/style.css", ["rail-atlas/style.css", "text/css"]],
    ["/rail-atlas/tracks-worker.js", ["rail-atlas/tracks-worker.js", "text/javascript"]],
    ["/rail-atlas/tracks.json.gz", ["rail-atlas/tracks.json.gz", "application/gzip"]],
    ["/rail-atlas/india-regions.geojson", ["rail-atlas/india-regions.geojson", "application/geo+json"]],
    ["/rail-atlas/stations.json", ["rail-atlas/stations.json", "application/json"]],
    ["/time.js", ["../src/common/time.js", "text/javascript"]],
    ["/playground/leaflet.js", ["../node_modules/leaflet/dist/leaflet.js", "text/javascript"]],
    ["/playground/leaflet.css", ["../node_modules/leaflet/dist/leaflet.css", "text/css"]],
    ["/playground/live-map.js", ["playground/live-map.js", "text/javascript"]],
    ["/refresh.js", ["shared/refresh.js", "text/javascript"]],
    ["/session.js", ["shared/session.js", "text/javascript"]],
    ["/health", ["health/index.html", "text/html"]],
    ["/health/app.js", ["health/app.js", "text/javascript"]],
    ["/health/style.css", ["health/style.css", "text/css"]],
    ["/logs", ["logs/index.html", "text/html"]],
    ["/logs/app.js", ["logs/app.js", "text/javascript"]],
    ["/docs/app.js", ["docs/app.js", "text/javascript"]],
    ["/docs/style.css", ["docs/style.css", "text/css"]],
    ["/logo.svg", ["shared/logo.svg", "image/svg+xml"]],
    ["/", ["home/index.html", "text/html"]],
    ["/theme.css", ["shared/theme.css", "text/css"]],
    ["/theme.js", ["shared/theme.js", "text/javascript"]],
    ["/ui.css", ["shared/ui.css", "text/css"]],
    ["/ui.js", ["shared/ui.js", "text/javascript"]],
    ["/express.svg", ["shared/express.svg", "image/svg+xml"]],
    ["/playground", ["playground/index.html", "text/html"]],
    ["/playground/", ["playground/index.html", "text/html"]],
    ["/playground/comparison.js", ["playground/comparison.js", "text/javascript"]],
    ["/playground/previews.js", ["playground/previews.js", "text/javascript"]],
    ["/playground/app.js", ["playground/app.js", "text/javascript"]],
    ["/playground/style.css", ["playground/style.css", "text/css"]],
    ["/playground/train.svg", ["playground/train.svg", "image/svg+xml"]],
]);
for (const slug of Object.keys(portal.pages)) {
    for (const suffix of ["", "/"]) assets.set("/" + slug + suffix, [slug + "/index.html", "text/html"]);
}
for (const slug of docs.pages.keys()) {
    for (const root of ["/docs", "/api-docs"]) {
        const path = slug ? root + "/" + slug : root;
        for (const url of [path, path + "/"]) assets.set(url, ["docs/index.html", "text/html", slug]);
        if (slug === "train-information") {
            for (const suffix of ["/request", "/request/"]) assets.set(path + suffix, assets.get(path));
        }
    }
}

// Only the catalog is static. Read the template and shared navigation on each request.
const layoutOptions = coachLayout.variants.map(value => "<option>" + value + "</option>").join("");
const categoryAliases = byCategory.categories.join(" ");
const categoryOptions = byCategory.categories
    .map(value => {
        const label = value.replaceAll("-", " ").replace(/\b[a-z]/g, c => c.toUpperCase());
        return '<option value="' + value + '">' + label + "</option>";
    })
    .join("");
const endpointModes = JSON.stringify(modes).replaceAll("<", "\\u003c");
const examples = JSON.stringify(docs.exampleData).replaceAll("&", "&amp;").replaceAll("<", "&lt;");

function renderPlayground(template) {
    return template
        .replace("<!-- layouts -->", () => layoutOptions)
        .replace("CATEGORY_ALIASES", () => categoryAliases)
        .replace("<!-- categories -->", () => categoryOptions)
        .replace("<!-- modes -->", () => endpointModes)
        .replace("<!-- examples -->", () => examples);
}

async function serve(path, res) {
    const [name, type, slug] = assets.get(path);
    const folder = join(__dirname, "../../frontend");
    let content = await readFile(join(folder, name));
    if (type === "text/html") {
        const header = await readFile(join(folder, "shared/header.html"), "utf8");
        const active = slug !== undefined ? "/api-docs" : path === "/" ? "/home" : path.replace(/\/$/, "");
        const nav = header
            .replace("<!-- directory -->", portal.directory)
            .replace('<a href="' + active + '"', '<a aria-current="page" href="' + active + '"');
        content = content.toString().replace("<!-- navigation -->", nav);
        if (path === "/health") {
            const catalog = JSON.stringify(require("../monitoring/health")()).replaceAll("<", "\\u003c");
            content = content.replace("<!-- checks -->", () => catalog);
        }
        if (slug !== undefined) content = docs.render(content, slug);
        if (name === "playground/index.html") content = renderPlayground(content);
        content = portal.render(content);
    }
    res.setHeader("Content-Type", type + "; charset=utf-8");
    res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; " +
            (name === "playground/index.html"
                ? "frame-src https://www.openstreetmap.org; img-src 'self' data: https://tile.openstreetmap.org; "
                : "img-src 'self' data:; ") +
            "object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    return res.end(content);
}

module.exports = { has: path => assets.has(path), serve };
