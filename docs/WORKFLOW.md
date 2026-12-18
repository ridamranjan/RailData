# Development workflow

[Home](../README.md) / [Contributing](../CONTRIBUTING.md) / Workflow

Run these commands from `RailData/` after [setup](SETUP.md). The server can stay stopped during offline tests.

## Choose the smallest useful check

| Change | Example regression command |
| --- | --- |
| Startup and port handoff | `node --test tests/start.test.js` |
| Request validation and errors | `node --test tests/common/error.test.js tests/common/response.test.js` |
| Rail Atlas and track generation | `node --test tests/frontend/atlas-tracks.test.js tests/frontend/portal.test.js` |
| Normalized API responses | `node --test tests/common/normalized-view.test.js` |
| Offline history experiments | `node --test tests/common/history-pilot.test.js` |
| Schedule combination | `node --test tests/common/schedules.test.js` |
| API docs, modes and assets | `node --test tests/frontend/playground/server.test.js` |
| Comparison and previews | `node --test tests/frontend/playground/comparison.test.js tests/frontend/playground/live-route.test.js` |
| Health and refresh | `node --test tests/frontend/health.test.js tests/common/refresh.test.js` |

Also run the affected endpoint's tests under `tests/api/v1/`. For example, use `node --test tests/api/v1/coach-layout/request.test.js` for coach layouts. Run `npm run quality` for lint and formatting checks. `npm run format` writes only the files selected by the `prettier` script. Review its diff before including changes.

## Add or change an endpoint

1. Identify the public path, method, provider spelling and response shape. Capture success, invalid input, missing data and upstream failure cases in tests.
2. Implement the handler in `src/api/v1/<slug>/`. Reuse the common validators and data access code where behavior matches.
3. Register the operation in [registry.js](../RailData/src/server/registry.js). Wire dispatch in [routes.js](../RailData/src/server/routes.js) or [lookup.js](../RailData/src/server/lookup.js). Verify allowed methods, query parameters, usage units, cancellation and sanitized logging.
4. Update the [picker](../RailData/frontend/playground/index.html), request controls, examples and [API pages](../RailData/src/docs/). Check the matching Health sample and any custom [checks](../RailData/src/monitoring/health.js).
5. Verify the rendered page, navigation and **Try in Playground** link. Use synthetic data for previews. Update [API notes](API.md) and [operations](OPERATIONS.md) if storage or refresh behavior changes.

## Test without provider traffic

Use [the test server](../RailData/test-support/server.js) for loopback requests. It defaults to an in-memory database. Use `temporaryDatabase: true` to exercise file-backed behavior. Stub upstream responses and restore mocks after each test. Cover cache hits, misses, expiry and concurrent requests when relevant. Avoid production databases and personal records.

## Measure an optimization

Choose a representative fixture and a correctness check before editing. Record Node or browser version, input size, cache state and the operation being timed. Warm up both versions, repeat the same workload and compare medians. Check output, HTTP status, headers and usage separately. For UI work, also compare desktop and narrow layouts, keyboard navigation and restored state. Report regressions and uncertainty alongside improvements.

## Before a push

Run `npm run quality` and `npm test`. CI installs with `npm ci --ignore-scripts` and runs these checks on Node.js 24. Review `git status --short`, `git diff --check` and `git diff --cached`. Confirm that the staged files match the intended change and the documentation describes the tested behavior.
