"use strict";

function startMaintenance(server) {
    const { maintain } = require("../api/v1/cancelled-trains/publication");
    const { istDate, istInstant } = require("../common/time");
    let cleanupTimer;
    function cleanup() {
        const day = istDate();
        try {
            maintain(day);
        } catch (err) {
            console.error("Exception cleanup failed", err.message);
            cleanupTimer = setTimeout(cleanup, 60000).unref();
            return;
        }
        const midnight = istInstant(day) + 86400000;
        cleanupTimer = setTimeout(cleanup, Math.max(1000, midnight - Date.now())).unref();
    }
    cleanup();
    const recovery = require("../refresh").manager();
    function retryExceptions() {
        try {
            recovery.recover()?.catch(error => console.error("Exception retry failed", error.message));
        } catch (error) {
            console.error("Recovery check failed", error.message);
        }
    }
    let schedule;
    function refreshTimetable() {
        try {
            for (const name of ["schedules", "erail"]) {
                recovery
                    .autoSchedule(name)
                    ?.catch(error => console.error(name + " sync failed", error.message));
            }
            recovery.run("timetable")?.catch(error => console.error("Timetable sync failed", error.message));
        } catch (error) {
            console.error("Timetable check failed", error.message);
        }
        // Align checks to the clock so midnight IST is a scheduled tick even after standby.
        schedule = setTimeout(refreshTimetable, 60000 - (Date.now() % 60000)).unref();
    }
    refreshTimetable();
    retryExceptions();
    const exceptionTimer = setInterval(retryExceptions, 15000).unref();
    server.once("close", () => {
        clearTimeout(cleanupTimer);
        clearTimeout(schedule);
        clearInterval(exceptionTimer);
        recovery.close();
    });
}

module.exports = function launch(createTrainServer) {
    const start = require("../start");
    const port = Number(process.argv.find(arg => arg.startsWith("--port="))?.slice(7) ?? 3000);
    const origin = "http://127.0.0.1:" + port;
    const server = createTrainServer({ autoMapSync: true });
    start(server, port, { replacePort: process.argv.includes("--replace-port") })
        .then(() => {
            console.log("RailData listening on " + origin);
            startMaintenance(server);
            if (process.platform === "win32" && process.argv.includes("--open")) {
                const { execFile } = require("node:child_process");
                const url = origin + "/playground";
                execFile("cmd.exe", ["/d", "/c", "start", "", url], { windowsHide: true }, error => {
                    if (error) console.warn("Open " + url + " in your browser.");
                });
            }
        })
        .catch(error => {
            console.error(
                error.code === "EADDRINUSE"
                    ? origin + " is still in use. Check the listener and your Windows permissions."
                    : error.message,
            );
            process.exitCode = 1;
        });
};
