# Contributing to RailData

Start with [setup](docs/SETUP.md) and the [development workflow](docs/WORKFLOW.md). The [architecture guide](docs/ARCHITECTURE.md) traces a request through the server and explains which modules own browser assets, storage and background work.

## Find the right module

The Node.js application lives in `RailData/`. Its API handlers are in `src/api/v1/`, shared utilities in `src/common/`, and the browser interface in `frontend/`. Shared adapters live in `src/common/provider/`. Schedule storage, the directory and combination logic live in `src/common/trains/`. Shared station directory queries and search validation live in `src/common/stations/`. Station snapshot readers and normalization live in `src/api/v1/station-amenities/`. Use temporary SQLite files to test both snapshot hits and cache misses. Tests live under `tests/`. Keep `.gitkeep` files only in empty API directories.

## Prepare a change

1. Create a branch and keep changes scoped to one feature or fix. Describe the expected behavior. For a fix, add a test that reproduces the failure. For an optimization, capture a baseline before editing.
2. Inside `RailData/`, install dependencies with `npm ci --ignore-scripts`. Run `npm run quality` and the affected tests during development. Run `npm test` before pushing.
3. Cover success, missing records and provider failures. Use synthetic fixtures and temporary databases so tests can run without provider access.
4. Register each new endpoint in `RailData/src/server/registry.js` with its route kind, method, Playground modes and Health sample. Update the Playground picker, API examples in `RailData/src/docs/`, any custom checks in `RailData/src/monitoring/health.js`, the README and matching tests.
5. Review `git diff --cached` before pushing. Keep local settings, credentials, passenger data, cookies, CAPTCHA images and runtime databases out of commits.

Keep methods, URLs, provider names, status codes, response fields, usage accounting and UI behavior stable unless the change explicitly requires otherwise. Follow the [endpoint checklist](docs/WORKFLOW.md#add-or-change-an-endpoint) to keep the API, navigation and documentation aligned.

## Code quality

`npm run quality` runs ESLint on the backend, build scripts, browser scripts, tests and test helpers, then checks formatting with Prettier. CI runs the same checks. Use `npm run format` to format the shared modules, test helpers and ESLint configuration listed in the `prettier` script in `RailData/package.json`.

Use the [test selection table](docs/WORKFLOW.md#choose-the-smallest-useful-check) to identify relevant regressions. Keep routine tests independent of live providers.

## Before submitting

- Update the README, relevant guides, examples and configuration when behavior or setup changes.
- Run `npm run quality` and the full `npm test` suite before pushing. Resolve failures and report any checks you could not run.
- Describe the behavior change and test results in the pull request. Include before and after measurements for performance changes. For interface changes, include a screenshot containing only safe sample data.
