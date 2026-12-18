# RailData

RailData is a local Node.js application for exploring Indian Railways data. Look up trains and stations, compare schedules from five providers, inspect live running information, or query saved data through an HTTP API. The browser Playground and API run on the same server.

[Setup](docs/SETUP.md) | [API guide](docs/API.md) | [Architecture](docs/ARCHITECTURE.md) | [Operations](docs/OPERATIONS.md) | [Contributing](CONTRIBUTING.md)

## Run locally

Install Node.js 22.13 or later and npm. From the repository root, run the following commands.

```sh
cd RailData
npm ci --ignore-scripts
npm start
```

Open the [home page](http://127.0.0.1:3000/) to browse the [API collection](http://127.0.0.1:3000/api-collection), run a local [Quickstart](http://127.0.0.1:3000/quickstart) lookup or review the [dashboard](http://127.0.0.1:3000/dashboard). Press Ctrl+K or Cmd+K to search pages and API references.

Open the [Playground](http://127.0.0.1:3000/playground). The server listens on `127.0.0.1:3000` by default. Startup enables background updates that may contact external providers. See [setup](docs/SETUP.md) for port options, Windows launcher behavior and troubleshooting.

### Try a local request

A coach layout works on a fresh checkout. Open [sleeper seat 7](http://127.0.0.1:3000/api/v1/coach-layout/SL-72?seat=7) or run this command in another terminal.

```sh
curl "http://127.0.0.1:3000/api/v1/coach-layout/SL-72?seat=7"
```

Expect HTTP 200, `success: true`, `data.capacity` of 72 and `data.selectedSeat.number` of 7. The layout shows the seat position. To check availability for a journey, use the [booking endpoints](docs/API.md#seat-availability).

## Find your next request

| Goal | Start here |
| --- | --- |
| Compare schedules or read a saved result | [Train information and Consensus](docs/API.md#schedules-and-train-search) |
| Find direct trains, station details or stopping patterns | [Stations and journeys](docs/API.md#stations-and-journeys) |
| Inspect a live board, map or past delays | [Live and historical data](docs/API.md#live-station) |
| Check a booking, chart, fare or seat availability | [Booking requests](docs/API.md#pnr-status) |
| Review cancellations and changes | [Train exceptions](docs/API.md#train-exceptions) |

The [interactive API reference](http://127.0.0.1:3000/api-docs) lists routes and parameters. [Code examples](http://127.0.0.1:3000/playground#code-examples) include cURL, JavaScript and Python. Python examples call the Node.js service. The [former Python server](docs/python-api.md) is retired.

## Understand the results

- **Live and saved data differ.** A fresh checkout may have no saved journeys or directory entries. Check [Health](http://127.0.0.1:3000/health) and the [refresh guide](docs/OPERATIONS.md) before starting bulk imports. Health checks can make live requests.
- **Usage depends on the route.** A combined lookup can contact several providers. [Logs](http://127.0.0.1:3000/logs) shows usage and provider timings. Send PNRs only in the documented POST body.
- **Coverage varies.** RailData is unofficial. Check timestamps and verify journey details with the operator before travelling.

## Develop

Read the [architecture overview](docs/ARCHITECTURE.md) and [development workflow](docs/WORKFLOW.md) for the request path, test fixtures and targeted commands. See [CONTRIBUTING.md](CONTRIBUTING.md) before submitting a change.

## License

RailData uses the [MIT license](LICENSE.md). External providers retain rights to their data.
