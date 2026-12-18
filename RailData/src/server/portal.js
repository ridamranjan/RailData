"use strict";
const docs = require("../docs");
const { modes } = require("./registry");

const pages = {
    home: "Home",
    "rail-atlas": "Rail Atlas",
    "api-collection": "API collection",
    dashboard: "Dashboard",
    quickstart: "Quickstart",
    "report-a-bug": "Report a bug",
    about: "About",
    "api-keys": "API keys",
    pricing: "Pricing",
    "quota-activation-guide": "Quota activation guide",
    faq: "FAQ",
    blog: "Blog",
    contact: "Contact",
    privacy: "Privacy",
    terms: "Terms",
    disclaimer: "Disclaimer",
};
const directory = Object.entries(pages)
    .map(([slug, title]) => `<a href="/${slug}">${title}</a>`)
    .join("");
const searchLinks = Object.keys(modes)
    .map(slug => `<a href="/api-docs/${slug}">${docs.pages.get(slug).title}<small>API reference</small></a>`)
    .join("");
const finder = `<dialog id="finder" aria-label="Search pages and APIs">
<div><input autofocus id="toolQuery" autocomplete="off" aria-label="Search pages and APIs" placeholder="Search pages and APIs…"><button aria-label="Close search">×</button></div>
<section><a href="/playground">Playground</a><a href="/api-docs">Docs</a><a href="/playground#code-examples">Code examples</a><a href="/logs">Logs</a><a href="/health">Health</a>${directory}${searchLinks}<p hidden>No matching pages or endpoints</p></section>
</dialog>`;
const columns = {
    Platform: ["home", "rail-atlas", "api-collection", "dashboard", "quickstart", "api-keys"],
    Resources: ["pricing", "quota-activation-guide", "blog", "faq", "report-a-bug"],
    Project: ["about", "contact", "privacy", "terms", "disclaimer"],
};
const footer = `<footer><div class="footGrid">
<div><a class="brand" href="/"><span class="brandMark"><img src="/logo.svg" alt="" width="36" height="36"></span>RailData</a>
<p>Indian Railways API platform</p>
<div class="track" aria-hidden="true"></div></div>
${Object.entries(columns)
    .map(
        ([label, slugs]) =>
            `<section><h2>${label}</h2>${slugs.map(slug => `<a href="/${slug}">${pages[slug]}</a>`).join("")}</section>`,
    )
    .join("")}
</div><div class="footBase"><span>RailData · API v1</span><a href="#top">Back to top ↑</a></div></footer>`;

const icons = [
    "M5 16V6Q5 3 12 3T19 6V16Q19 19 16 19H8Q5 19 5 16ZM5 11H19M12 5V11M8 15H9M15 15H16M8 19L6 22M16 19L18 22",
    "M2 12H7L10 4L14 20L17 12H22",
    "M12 22Q4 14 4 9A8 8 0 1 1 20 9Q20 14 12 22ZM15 9A3 3 0 1 1 9 9A3 3 0 1 1 15 9Z",
    "M3 5H21V10A2 2 0 0 0 21 14V19H3V14A2 2 0 0 0 3 10ZM14 6V8M14 11V13M14 16V18",
    "M3 19V9M9 19V4M15 19V12M21 19V6",
    "M4 5H20V19H4ZM8 9L11 12L8 15M14 15H17",
];
function tile(index, title, text, url) {
    return `<a class="feature" href="${url}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[index]}"/></svg><h2>${title}</h2><p>${text}</p></a>`;
}
const featured = [
    [0, "Train information", "Look up routes, stops and running days.", "train-information"],
    [1, "Live train status", "Track arrivals, departures and delays.", "live-train-status"],
    [2, "Station timetable", "Find trains calling at a station.", "station-timetable"],
    [3, "PNR status", "Check reservation and chart status.", "pnr-status"],
    [4, "Train history", "Review past runs and delays.", "train-history"],
    [5, "Coach layout", "Explore seats and berth positions.", "coach-layout"],
]
    .map(([i, t, d, slug]) => tile(i, t, d, "/api-docs/" + slug))
    .join("");
const tools =
    tile(4, "Logs", "Inspect individual requests.", "/logs") +
    tile(1, "Health", "Review syncs and endpoint checks.", "/health") +
    tile(5, "Playground", "Try a new API request.", "/playground");
const endpoints = Object.entries(modes)
    .map(([slug, options]) => {
        const { group, badge, title } = docs.pages.get(slug);
        return `<section data-group="${group}"><small>${group}</small><h2>${title}</h2><code>${badge} /api/v1/${slug}</code><div class="actions"><a href="/api-docs/${slug}">Reference</a><a href="/playground?endpoint=${slug}&amp;mode=${options[0]}">Try it ↗</a></div></section>`;
    })
    .join("");
function render(html) {
    return html
        .replace("<!-- featured -->", featured)
        .replace("<!-- tools -->", tools)
        .replace("<!-- endpoints -->", endpoints)
        .replace(
            "</head>",
            '<link rel="stylesheet" href="/ui.css"><link rel="stylesheet" href="/theme.css"><script src="/theme.js"></script><script defer src="/ui.js"></script></head>',
        )
        .replace("</body>", footer + finder + "</body>");
}
module.exports = { pages, directory, render };
