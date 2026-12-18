# Set up RailData

[Home](../README.md) / Setup

Use Node.js 22.13 or later with npm. CI runs Node.js 24. RailData uses the built-in `node:sqlite` module. You do not need a separate database server.

## Start from a checkout

From the repository root, enter the folder containing [package.json](../RailData/package.json). The repository name on disk can vary.

```sh
cd RailData
node --version
npm ci --ignore-scripts
npm start
```

Keep the terminal open. In Windows PowerShell, use `npm.cmd` if script execution is restricted. The default address is `http://127.0.0.1:3000`. To use another port, run `npm start -- --port=3100` and adjust the links in these guides.

**Network activity.** Starting the server enables background station and map updates and checks for due maintenance. Some jobs can make thousands of requests. For offline development, use the [targeted tests](WORKFLOW.md) instead of starting the application.

## Verify the installation

1. Open the [Playground](http://127.0.0.1:3000/playground). Check that the endpoint picker opens.
2. Open [seat 7 in a sleeper coach](http://127.0.0.1:3000/api/v1/coach-layout/SL-72?seat=7). Expect HTTP 200 and a JSON response with `success` set to `true`. The layout is illustrative. It does not indicate ticket availability.
3. Open [API documentation](http://127.0.0.1:3000/api-docs/coach-layout) to see the route, parameters and examples.

The seat map is built locally. It requires neither saved schedules nor provider credentials. For optional provider configuration, consult [.env.example](../RailData/.env.example). Keep credentials out of tracked files and examples.

## Choose a data source

| Goal | Where to start |
| --- | --- |
| Inspect a schedule | Select **Train information**, choose NTES and enter `12345`. **Run request** may contact the provider. |
| Compare results | Open **Comparison** to inspect source choices, then **Combined** to see the merged response. |
| Read a saved result | Use `/api/v1/train-information/database/NTES/12345` after a successful save. A 404 can mean no unexpired response exists. |
| Populate search results | Review the [sync commands and their cost](OPERATIONS.md) before importing train or station data. |

## Stop or restart

Press Ctrl+C in the server terminal to stop it. Starting the same checkout on the same port again allows active requests up to two seconds to finish. Plain `npm start` reports a conflict if an unrelated application owns the port.

**Windows launcher warning.** [start.bat](../start.bat) installs missing dependencies, starts RailData and opens the browser. It passes `--replace-port` and can forcibly stop another application on port 3000. Use the terminal command with a different port to avoid interrupting that application.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| npm cannot find the package | Run commands inside `RailData/`, beside the lockfile. |
| SQLite is unavailable | Check `node --version` in the terminal running npm. |
| A lookup returns no saved data | Check the selected date in India and the last successful import on [Health](http://127.0.0.1:3000/health). |
| IndianRailways requests a CAPTCHA | The optional local helper is excluded from this checkout. Other adapters and offline tests work independently. |
| A live request fails | Check the HTTP status and `error.code`. Verify provider availability before retrying. Never include a passenger record in a bug report. |
