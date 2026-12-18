"use strict";

// Work in quantized coordinates. A constant longitude scale keeps the search heuristic consistent.
function distance(a, b) {
    return Math.hypot(a[0] - b[0], (a[1] - b[1]) * 0.9);
}

class Queue {
    items = [];
    push(priority, vertex) {
        const entry = { priority, vertex };
        let i = this.items.length;
        this.items.push(entry);
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (this.items[parent].priority <= priority) break;
            this.items[i] = this.items[parent];
            i = parent;
        }
        this.items[i] = entry;
    }
    pop() {
        const items = this.items;
        const first = items[0];
        const last = items.pop();
        if (!items.length) return first;
        let i = 0;
        while (2 * i + 1 < items.length) {
            let child = 2 * i + 1;
            if (items[child + 1]?.priority < items[child].priority) child++;
            if (items[child].priority >= last.priority) break;
            items[i] = items[child];
            i = child;
        }
        items[i] = last;
        return first;
    }
}

function createNetwork({ scale, lines }) {
    const cells = new Map();
    const vertices = new Map();
    const endpoints = new Set();
    const cache = new Map();
    const cellSize = scale / 100;
    const cellKey = (y, x) => y * 10_000 + x;
    const degreePoint = vertex => vertex.xy.map(value => value / scale);

    function vertexAt(y, x) {
        const key = y * 2 ** 22 + x;
        if (!vertices.has(key)) {
            const vertex = { xy: [y, x], edges: new Map() };
            vertices.set(key, vertex);
            const cell = cellKey(Math.floor(y / cellSize), Math.floor(x / cellSize));
            if (!cells.has(cell)) cells.set(cell, []);
            cells.get(cell).push(vertex);
        }
        return vertices.get(key);
    }

    function connect(a, b) {
        if (a === b || a.edges.has(b)) return;
        const cost = distance(a.xy, b.xy);
        a.edges.set(b, cost);
        b.edges.set(a, cost);
    }

    for (const line of lines) {
        let previous = vertexAt(line[0], line[1]);
        endpoints.add(previous);
        for (let i = 2; i < line.length; i += 2) {
            const [y, x] = previous.xy;
            const target = vertexAt(line[i], line[i + 1]);
            // Keep snap candidates near station points even on long straight track segments.
            const pieces = Math.ceil(distance(previous.xy, target.xy) / (0.003 * scale));
            for (let part = 1; part < pieces; part++) {
                const next = vertexAt(
                    Math.round(y + ((line[i] - y) * part) / pieces),
                    Math.round(x + ((line[i + 1] - x) * part) / pieces),
                );
                connect(previous, next);
                previous = next;
            }
            connect(previous, target);
            previous = target;
        }
        endpoints.add(previous);
    }

    function* nearby([y, x]) {
        const cy = Math.floor(y / cellSize);
        const cx = Math.floor(x / cellSize);
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                yield* cells.get(cellKey(cy + dy, cx + dx)) || [];
            }
        }
    }

    // Close small digitization gaps between line ends without joining crossings.
    for (const end of endpoints) {
        for (const other of nearby(end.xy)) {
            if (end !== other && endpoints.has(other) && distance(end.xy, other.xy) <= 0.00024 * scale) {
                connect(end, other);
            }
        }
    }

    function candidates(point) {
        const nearbyVertices = [...nearby(point)]
            .map(vertex => ({ vertex, offset: distance(point, vertex.xy) }))
            .filter(({ offset }) => offset <= 0.008 * scale)
            .sort((a, b) => a.offset - b.offset);
        const nearest = nearbyVertices[0]?.offset;
        return nearbyVertices.filter(({ offset }) => offset <= nearest + 0.0015 * scale).slice(0, 12);
    }

    function findPath(from, to) {
        const start = from.map(value => value * scale);
        const end = to.map(value => value * scale);
        const separation = distance(start, end);
        if (!separation || separation > 2 * scale) return null;
        const origins = candidates(start);
        const goals = new Map(candidates(end).map(({ vertex, offset }) => [vertex, offset * 2]));
        if (!origins.length || !goals.size) return null;
        const costs = new Map();
        const parents = new Map();
        const queue = new Queue();
        const estimate = vertex => distance(vertex.xy, end);
        let best = null;
        let limit = separation * 2.6 + 0.025 * scale;
        for (const { vertex, offset } of origins) {
            costs.set(vertex, offset * 2);
            queue.push(offset * 2 + estimate(vertex), vertex);
        }
        for (let i = 0; queue.items.length && i < 8_000; i++) {
            const { vertex, priority } = queue.pop();
            if (priority >= limit) break;
            const cost = costs.get(vertex);
            if (priority > cost + estimate(vertex)) continue;
            const finish = cost + goals.get(vertex);
            if (finish < limit) {
                best = vertex;
                limit = finish;
            }
            for (const [next, weight] of vertex.edges) {
                const candidate = cost + weight;
                const score = candidate + estimate(next);
                if (score >= limit || candidate >= (costs.get(next) ?? Infinity)) continue;
                costs.set(next, candidate);
                parents.set(next, vertex);
                queue.push(score, next);
            }
        }
        if (!best || !parents.has(best)) return null;
        const route = [];
        for (let vertex = best; vertex; vertex = parents.get(vertex)) route.push(degreePoint(vertex));
        return route.reverse();
    }

    return function route(waypoints) {
        const path = [];
        for (let i = 1; i < waypoints.length; i++) {
            const from = waypoints[i - 1];
            const to = waypoints[i];
            if (distance(from, to) < 1 / scale) continue;
            const key = from.join(",") + "/" + to.join(",");
            if (!cache.has(key)) {
                if (cache.size >= 4096) cache.delete(cache.keys().next().value);
                cache.set(key, findPath(from, to));
            }
            const leg = cache.get(key);
            if (!leg) return null;
            // Adjacent legs must share the same track vertex. Avoid drawing a chord between tracks.
            if (path.length && distance(path.at(-1), leg[0]) > 0.00024) return null;
            path.push(...leg);
        }
        return path.length > 1 ? path : null;
    };
}

let network;
self.onmessage = async ({ data: { revision, plans } }) => {
    try {
        network ??= (async () => {
            const response = await fetch("/rail-atlas/tracks.json.gz");
            if (!response.ok) throw new Error("Track data unavailable");
            const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
            return createNetwork(await new Response(stream).json());
        })();
        const route = await network;
        self.postMessage({ revision, paths: plans.map(route) });
    } catch {
        network = undefined;
        self.postMessage({ revision, paths: [] });
    }
};
