"use strict";

const { readFile } = require("node:fs/promises");
const { resolve } = require("node:path");
const { runInNewContext } = require("node:vm");
const { gzipSync } = require("node:zlib");
const assert = require("node:assert/strict");
const test = require("node:test");

async function workerFor(data) {
    const source = await readFile(resolve(__dirname, "../../frontend/rail-atlas/tracks-worker.js"), "utf8");
    let response;
    const self = { postMessage: message => (response = JSON.parse(JSON.stringify(message))) };
    runInNewContext(source, {
        self,
        fetch: async () => new Response(data),
        Response,
        DecompressionStream,
    });
    return async plans => {
        await self.onmessage({ data: { plans, revision: 1 } });
        assert.equal(response.revision, 1);
        return response.paths;
    };
}

test("track matching follows a curve and refuses to jump to a disconnected line", async () => {
    const route = await workerFor(
        gzipSync(
            JSON.stringify({
                scale: 20_000,
                lines: [
                    [400000, 1500000, 400200, 1500000, 400400, 1500200, 400400, 1500500],
                    [400060, 1500600, 400060, 1501000],
                ],
            }),
        ),
    );
    const from = [20, 75];
    const to = [20.02, 75.025];
    const [forward, reverse, disconnected] = await route([
        [from, to],
        [to, from],
        [from, [20.003, 75.05]],
    ]);
    assert.deepEqual(forward[0], from);
    assert.deepEqual(forward.at(-1), to);
    assert.ok(forward.some(([lat, lon]) => lat === 20.01 && lon === 75));
    assert.deepEqual(reverse, forward.toReversed());
    assert.equal(disconnected, null);
});

test("the bundled railway data traces the Diphu to Daldali station pair", async () => {
    const data = await readFile(resolve(__dirname, "../../frontend/rail-atlas/tracks.json.gz"));
    const route = await workerFor(data);
    const [[from, ...path]] = await route([
        [
            [25.83725, 93.438384],
            [25.820221, 93.517152],
        ],
    ]);
    assert.ok(path.length > 20);
    assert.ok(Math.abs(from[1] - 93.438384) < 0.008);
    assert.ok(Math.abs(path.at(-1)[1] - 93.517152) < 0.008);
});

test("track builder keeps junctions while simplifying collinear points", async t => {
    const { execFileSync } = require("node:child_process");
    const { mkdtemp, rm, writeFile } = require("node:fs/promises");
    const { tmpdir } = require("node:os");
    const { gunzipSync } = require("node:zlib");
    const dir = await mkdtemp(resolve(tmpdir(), "rail-atlas-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const input = resolve(dir, "tracks.geojsonl");
    const output = resolve(dir, "tracks.json.gz");
    const features = [
        {
            geometry: {
                type: "LineString",
                coordinates: [
                    [75, 20],
                    [75, 20],
                    [75.0005, 20],
                    [75.001, 20],
                    [75.002, 20],
                ],
            },
        },
        {
            geometry: {
                type: "MultiLineString",
                coordinates: [
                    [
                        [75.001, 20],
                        [75.001, 20.001],
                    ],
                ],
            },
        },
    ];
    await writeFile(input, features.map(feature => JSON.stringify(feature)).join("\n"));
    execFileSync(process.execPath, [
        resolve(__dirname, "../../scripts/build-atlas-tracks.js"),
        input,
        output,
    ]);
    const { scale, lines } = JSON.parse(gunzipSync(await readFile(output)));
    assert.equal(scale, 20000);
    assert.deepEqual(lines, [
        [400000, 1500000, 400000, 1500020, 400000, 1500040],
        [400000, 1500020, 400020, 1500020],
    ]);
});
