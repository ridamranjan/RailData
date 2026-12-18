"use strict";

const { createReadStream, writeFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
const { gzipSync } = require("node:zlib");

const scale = 20_000; // About five metres per unit in India.

async function buildTracks(input, output) {
    const lines = [];
    const shared = new Set();
    const seen = new Set();
    for await (const row of createInterface({ input: createReadStream(input), crlfDelay: Infinity })) {
        const geometry = JSON.parse(row).geometry;
        if (!geometry) continue;
        const paths =
            geometry.type === "LineString"
                ? [geometry.coordinates]
                : geometry.type === "MultiLineString"
                  ? geometry.coordinates
                  : [];
        for (const path of paths) {
            const points = [];
            let previous;
            for (const [lon, lat] of path) {
                const y = Math.round(lat * scale);
                const x = Math.round(lon * scale);
                const id = y * 2 ** 22 + x;
                if (id === previous) continue;
                if (seen.has(id)) shared.add(id);
                seen.add(id);
                points.push([y, x, id]);
                previous = id;
            }
            if (points.length > 1) lines.push(points);
        }
    }

    // Simplify gently, preserving all shared vertices and each line's ends.
    const packed = lines.map(points => {
        const result = points[0].slice(0, 2);
        let anchor = 0;
        for (let i = 1; i < points.length - 1; i++) {
            const [y, x, id] = points[i];
            const [ay, ax] = points[anchor];
            const [by, bx] = points[i + 1];
            const length = Math.hypot(by - ay, bx - ax);
            const deviation = Math.abs((by - ay) * (x - ax) - (bx - ax) * (y - ay)) / (length || 1);
            const forward = (y - ay) * (by - y) + (x - ax) * (bx - x) >= 0;
            if (shared.has(id) || length > 60 || deviation > 1 || !forward) {
                result.push(y, x);
                anchor = i;
            }
        }
        result.push(...points.at(-1).slice(0, 2));
        return result;
    });
    writeFileSync(output, gzipSync(JSON.stringify({ scale, lines: packed }), { level: 9 }));
}

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error("Pass the IR_Tracks.geojsonl input and tracks.json.gz output paths.");
buildTracks(input, output).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
