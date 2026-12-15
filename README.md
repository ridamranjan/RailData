# RailData

RailData lets you fetch an Indian train schedule from one provider, save it in SQLite, and compare it with schedules from four other providers. The browser playground shows which source supplied each field in the combined result.

**Train information** is the first implemented endpoint in the [Node.js app](RailData/). The playground lists 37 other planned endpoints and marks them unavailable. The separate [Python schedule service](docs/python-api.md) uses its own configuration and database.

## Run the playground

Install Node.js 22.13 or newer with npm. From a terminal, run

```sh
git clone https://github.com/ridamranjan/RailData.git
cd RailData/RailData
npm ci
npm start
```

The first directory is the checkout. The second contains [package.json](RailData/package.json). In Windows PowerShell, use `npm.cmd` if script execution is restricted.

Open [the playground](http://127.0.0.1:3000/playground). It starts with a local lookup for train `12345`. **A fresh checkout has no saved trains**, so a 404 is expected until you save a record.

1. Select **Train information** and **Live provider**. Choose **NTES**, enter `12345`, and click **Run request**. This contacts NTES and saves a successful response.
2. Repeat with another provider to compare results. Each request uses only the selected provider.
3. Open **Comparison** to inspect train details and route stops. Green checks identify the selected source, amber highlights disagreements, and lavender marks missing values.
4. Select **Combined** in the explorer to inspect the public response. Both Combined and Comparison use local data only.

The playground also shows HTTP status, response time, JSON, a timetable preview and code snippets. The Cache control is reserved for future use. The stored-provider HTTP route is available directly.

## Train information API

All routes use GET. The server listens on `127.0.0.1:3000`. Use five digits for the train number and preserve leading zeros. `00000` is invalid.

| Path | Behaviour |
| --- | --- |
| `/api/v1/train-information/request/{provider}/{trainNo}` | Fetch one live schedule and update that provider’s record on success. |
| `/api/v1/train-information/database/{provider}/{trainNo}` | Read one saved provider response without refreshing it. |
| `/api/v1/train-information/{trainNo}` | Combine the available saved schedules without contacting providers. |

For example, after saving an NTES response, compare the stored and combined results with

```sh
curl http://127.0.0.1:3000/api/v1/train-information/database/NTES/12345
curl http://127.0.0.1:3000/api/v1/train-information/12345
```

Success responses contain `success`, `data.trainInfo` and `data.route`. The [public field list](RailData/src/api/v1/train-information/public.js) defines the exact shape. Missing scalar values can be null. The first arrival and last departure use `--`. Running days use seven bits starting on Monday.

Errors include `status`, `error.code` and `error.message`. Invalid inputs return 400. A missing stored schedule returns 404. Live requests can fail when an upstream service changes its page, rejects a request or times out.

## Providers and storage

Supported provider names are `NTES`, `IndianRailways`, `RailYatri`, `ConfirmTKT` and `eRail`. Names are case-insensitive. Live access depends on provider availability and permission. This is an unofficial project. Verify journey details with the operator before travelling.

The IndianRailways adapter may require a manual CAPTCHA. Its optional local Python helper is excluded from the repository. Without the helper, a challenge cannot be completed. The other adapters and offline tests work independently.

The first successful save creates `RailData/database/train-information.sqlite`. RailData keeps the latest successful result per train and provider, the parsed provider schedule and comparison metadata. Failed requests leave previous records intact. Stored data has no automatic expiry.

The [combiner](RailData/src/api/v1/train-information/combine.js) selects the most common station sequence, then the most common distance within that group. Ties follow IndianRailways, NTES, RailYatri, ConfirmTKT and eRail in that order. Compatible schedules fill missing fields and contribute travel classes. Repeated visits to a station are matched by occurrence. A combined schedule can contain conflicting source observations and is not a guarantee of current service.

## Development

Run the offline Node.js tests from the directory containing `package.json`.

```sh
npm test
```

Tests use local fixtures, temporary databases and loopback HTTP servers. No live provider credentials are required. See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout and submission checks.

## License

See the [MIT license](LICENSE.md) and [reference notices](licenses/README.md). External providers retain rights to their data.
