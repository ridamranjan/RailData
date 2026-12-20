"use strict";

const { once } = require("node:events");

async function serve(host, port) {
    const server = require("./src/server")({ autoMapSync: true });
    const { startMaintenance } = require("./src/server/lifecycle");
    await once(server.listen(port, host), "listening");
    console.log(`RailData listening on ${host} port ${port}. Open /health to run API checks.`);

    function stop() {
        process.removeListener("SIGINT", stop);
        process.removeListener("SIGTERM", stop);
        server.close();
        // Active syncs may run for hours. The next process resumes from SQLite checkpoints.
        setTimeout(() => process.exit(), 5000).unref();
    }

    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    try {
        startMaintenance(server);
    } catch (error) {
        stop();
        throw error;
    }
}

async function checkHealth(origin) {
    const { checks } = require("./src/monitoring/health")();
    const request = (path, options) => fetch(new URL(path, origin), {
        ...options,
        redirect: "error",
        signal: AbortSignal.timeout(90000),
    });

    let publishedDate;
    try {
        const response = await request("/sync/status");
        const { dates, today } = await response.json();
        if (response.ok && Array.isArray(dates)) {
            publishedDate = dates.includes(today) ? today : dates.at(-1);
        }
    } catch {
        // The cancellations endpoint defaults to the current IST date.
    }

    let failed = 0;
    for (const check of checks) {
        const started = performance.now();
        const path = check.slug === "cancelled-trains" && publishedDate
            ? check.path + "?" + new URLSearchParams({ date: publishedDate })
            : check.path;
        let ok = false;
        let detail;
        try {
            const response = await request(path, {
                method: check.method,
                headers: check.body ? { "Content-Type": "application/json" } : undefined,
                body: check.body ? JSON.stringify(check.body) : undefined,
            });
            const body = await response.json();
            const expectedMissingBooking = check.slug === "pnr-status"
                && response.status === 404
                && response.headers.get("X-PNR-Result") === "not-found"
                && body?.error?.code === "NOT_FOUND";
            ok = expectedMissingBooking || (
                response.ok && body?.success === true && body.data !== null && typeof body.data === "object"
            );
            detail = expectedMissingBooking ? "test PNR has no booking" : `HTTP ${response.status}`;
        } catch (error) {
            detail = error.name === "TimeoutError" ? "timed out" : "request or JSON parsing failed";
        }
        if (!ok) failed++;
        const elapsed = Math.round(performance.now() - started);
        console.log(`${ok ? "PASS" : "FAIL"} ${check.slug} [${check.type}] · ${detail} · ${elapsed} ms`);
    }
    console.log(`${checks.length - failed}/${checks.length} checks passed.`);
    if (failed) process.exitCode = 1;
}

async function main() {
    const { values } = require("node:util").parseArgs({
        options: { check: { type: "boolean" }, host: { type: "string" }, port: { type: "string" } },
    });
    const host = values.host ?? process.env.HOST ?? "127.0.0.1";
    const port = Number(values.port ?? process.env.PORT ?? 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("Port must be an integer from 1 to 65535.");
    }
    if (values.check) {
        const localHost = host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host;
        const address = require("node:net").isIPv6(localHost) ? `[${localHost}]` : localHost;
        const origin = `http://${address}:${port}`;
        // Fail early when the server is unreachable instead of repeating connection failures.
        const response = await fetch(new URL("/health", origin), {
            redirect: "error",
            signal: AbortSignal.timeout(5000),
        });
        await response.body?.cancel();
        if (!response.ok) throw new Error(`Health page returned HTTP ${response.status}.`);
        await checkHealth(origin);
    } else {
        await serve(host, port);
    }
}

main().catch(error => {
    console.error("RailData:", error.cause?.code ?? error.message);
    process.exitCode = 1;
});
