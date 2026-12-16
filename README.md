# RailData

RailData provides Indian train schedules from five providers. Consensus combines their results into one timetable. The playground’s Comparison tab shows which sources supplied each field in the stored combination.

The [Node.js app](RailData/) supports **Train information** for full schedules, **Train by number** for summaries and **Trains by name** for name searches. The playground marks 35 other endpoints as planned.

## Run the playground

On Windows with Node.js 22.13+ and npm installed, double-click [start.bat](start.bat) in the repository root. It opens the playground in your default browser, reusing a running RailData server or installing missing dependencies and starting one. Keep the server window open while using the playground.

Install Node.js 22.13 or newer with npm. From a terminal, run

```sh
git clone https://github.com/ridamranjan/RailData.git
cd RailData/RailData
npm ci
npm start
```

The first directory is the checkout. The second contains [package.json](RailData/package.json). In Windows PowerShell, use `npm.cmd` if script execution is restricted.

Running `npm start` again replaces the running server from this checkout. Active requests have up to two seconds to finish. If another application owns port 3000, RailData leaves it running and reports the conflict.

Open [the playground](http://127.0.0.1:3000/playground). Opening the page does not call providers. A fresh checkout has no saved trains.

1. Select **Train information** and **Live provider**. Choose **NTES**, enter `12345`, and click **Run request**.
2. Repeat with another provider to compare results. Each request uses only the selected provider.
3. Open **Comparison** to inspect train details and route stops. Green checks identify the selected source, amber highlights disagreements, and lavender marks missing values.
4. Select **Combined** in the explorer to inspect the public response. Combined merges the available results from five providers. If all fail, it returns an error. Comparison stays local and excludes expired records.

The playground also shows HTTP status, response time, JSON, a timetable preview and code snippets.

## Explore the API

- In the [Train information docs](http://127.0.0.1:3000/api-docs/train-information), select **Consensus**, **Fallback**, or one of the five individual providers. The route and code examples update with your selection. **Try in Playground** carries it over to the explorer. Click **Run request** to execute it.
- [Code examples](http://127.0.0.1:3000/playground#code-examples) shows separate provider and error cards with cURL, JavaScript and Python requests alongside expected JSON. Green and red indicators show endpoint availability.
- [Logs](http://127.0.0.1:3000/logs) shows seven or fourteen days of activity in IST. Fallback tries IndianRailways, NTES, ConfirmTKT, eRail and RailYatri in order until one succeeds. Name searches count successful batches. Other Fallback routes count attempted lookups. Each Consensus request counts as five lookups, including failed lookups. Expand its history row to see each provider’s status and duration. Stored train information and number lookups count once. RailData saves sanitized paths, timestamps, statuses and timings in `RailData/database/requests.sqlite`. Old rows are removed on the next logged request after 14 days.
- To use another port, run `npm start -- --port=3001` and adjust the links accordingly.

## Train lookup APIs

### Trains by name

Run `npm run sync:trains` to populate the internal directory on a new installation. [Trains by name](http://127.0.0.1:3000/api-docs/trains-by-name) matches case-insensitive substrings and checks up to ten distinct train numbers by default in ascending order. Use `?count=1` through `?count=100`. Only successful schedules count. Each started block of ten successes counts as 1× API usage. Zero successes cost zero. The `X-API-Usage` header reports the total. Encode spaces as `%20`.

| GET path | Behaviour |
| --- | --- |
| `/api/v1/trains-by-name/bbs` | Search across the directory using available schedules. |
| `/api/v1/trains-by-name/request/NTES/bbs` | Search the directory and obtain missing timetable details from NTES. |
| `/api/v1/trains-by-name/database/NTES/bbs` | Search with saved NTES details only. |

Each result includes `trainNo`, `trainName`, `daysOfRun`, `trainType`, `sourceDeparture`, `travelMinutes` and `scheduleFetchedAt`. Missing details are null. An unmatched query returns an empty list. All five individual providers are supported. `/api/v1/trains-by-name/request/Fallback/bbs?count=20` tries providers in order for each of up to 20 matches.

### Train information and Train by number

All routes use GET. The server listens on `127.0.0.1:3000`. Use five digits for the train number and preserve leading zeros. `00000` is invalid.

| Path | Behaviour |
| --- | --- |
| `/api/v1/train-information/request/{provider}/{trainNo}` | Choose `Consensus`, `Fallback` or an individual provider. |
| `/api/v1/train-information/database/{provider}/{trainNo}` | Read an unexpired response without refreshing it. Use Consensus to combine stored schedules locally. |
| `/api/v1/train-information/{trainNo}` | Compatibility alias for Consensus. |

For example, after saving an NTES response, compare the stored and combined results locally with

```sh
curl http://127.0.0.1:3000/api/v1/train-information/database/NTES/12345
curl http://127.0.0.1:3000/api/v1/train-information/request/Fallback/12345
curl http://127.0.0.1:3000/api/v1/train-information/database/Consensus/12345
```

[Train by number](http://127.0.0.1:3000/api-docs/train-by-number) supports individual providers and Fallback. The short route defaults to NTES. For example, `GET /api/v1/train-by-number/request/NTES/22824` returns `success`, `data.query`, `data.count` and `data.trains`. Each train has `trainNo`, `trainName`, `daysOfRun` and `trainType`. All three endpoints share provider records. Try `GET /api/v1/train-by-number/request/Fallback/20861` for the first available summary.

Train information returns `data.trainInfo` and `data.route`. The [public field list](RailData/src/api/v1/train-information/public.js) defines the exact shape. Missing scalar values can be null. The first arrival and last departure use `--`. Running days use seven bits starting on Monday.

Errors include `status`, `error.code` and `error.message`. Invalid inputs return 400. A missing stored schedule returns 404. Live requests can fail when an upstream service changes its page, rejects a request or times out.

## Providers and storage

Live provider names are `NTES`, `IndianRailways`, `RailYatri`, `ConfirmTKT` and `eRail`. Names are case-insensitive. Live access depends on provider availability and permission. This is an unofficial project. Verify journey details with the operator before travelling.

The IndianRailways adapter may require a manual CAPTCHA. Its optional local Python helper is excluded from the repository. Without the helper, a challenge cannot be completed. The other adapters and offline tests work independently.

Run `npm run sync:trains` to update the internal IndianRailways name and number mappings. Successful schedule saves also update these mappings. They persist independently of timetable expiry.

The first successful save creates `RailData/database/train-information.sqlite`. RailData keeps the latest successful result per train and provider, the parsed provider schedule and comparison metadata. Failed requests leave previous records intact. Records expire 24 hours after the successful fetch. Reads never extend that window. Expired records remain on disk until replaced and are excluded from responses, including local-only lookups.

The [combiner](RailData/src/common/trains/combine.js) selects the most common station sequence, then the most common distance within that group. Ties follow IndianRailways, NTES, RailYatri, ConfirmTKT and eRail in that order. Compatible schedules fill missing fields and contribute travel classes. Repeated visits to a station are matched by occurrence. A combined schedule can contain conflicting source observations and is not a guarantee of current service.

## Development

Run the offline Node.js tests from the directory containing `package.json`.

```sh
npm test
```

Tests use local fixtures, temporary databases and loopback HTTP servers. No live provider credentials are required. See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout and submission checks.

## License

See the [MIT license](LICENSE.md). External providers retain rights to their data.
