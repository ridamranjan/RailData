"use strict";

const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

// A separate directory also isolates sibling databases created by sync jobs.
module.exports = function temporaryDatabase(t, close) {
    const folder = mkdtempSync(join(tmpdir(), "raildata-test-"));
    t.after(async () => {
        try {
            await close?.();
        } finally {
            rmSync(folder, { recursive: true, force: true });
        }
    });
    return join(folder, "test.sqlite");
};
