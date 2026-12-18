# Normalized API results and data audit

Send the header `X-RailData-View: normalized` with a regular v1 request. For example, read a saved schedule using the following command.

```sh
curl -H "X-RailData-View: normalized" "http://127.0.0.1:3000/api/v1/train-information/database/Consensus/12345"
```

The server echoes the header on converted successes. Original responses remain available by omitting the header. The same projection runs after request, database, sequential and Consensus lookups. Provider selection, cache expiry, usage charges and error bodies are unchanged. Enrichment reads local data and makes no extra provider calls. Raw observations and existing SQLite schemas remain intact.

## Reading a result

- `data` holds the endpoint result. Train numbers retain leading zeros. Station codes and names use uppercase. Journey dates use YYYY-MM-DD, running days use Monday-first weekday arrays and class lists use distinct codes. Missing or invalid dates become null. Report timestamps keep their source format.
- `stations` is keyed by station code. For example, resolve a schedule stop with `result.stations[result.data.route[0].stationCode]`. Coordinates live here once per station. The first complete in-bounds pair from the response takes precedence over the directory. The bounds are 6–38° N and 67–98° E. A review flag suppresses both sources. The field `coordinateSource` is `response`, `directory` or null. A response can itself contain previously enriched data.
- `consensusSchedules` is keyed by train number. Entries show saved train type, running days, source departure, full travel minutes and fetch time. These summaries can be older than the requested record. They describe the whole service and do not determine a segment duration, booking, exception or live position. Both indexes can be empty.

## Audit on 18 December 2026

Run `node src/audit.js --replay` from RailData to repeat the local inventory, JSON checks and schedule coverage analysis. Omit `--replay` for the baseline only. Counts change with refreshes. All 14 SQLite files passed quick_check. The inspected payload, data, schedule and metadata columns contained no malformed JSON. This checks storage integrity only. Operational tables were counted without displaying request paths or booking records.

| Schedule source | Saved trains | Stops | Missing pair before | Missing platform | Directory pairs used | Unresolved after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ConfirmTKT | 5,201 | 114,975 | 114,975 | 114,975 | 114,925 | 50 |
| IndianRailways | 81 | 1,103 | 1,103 | 1,103 | 1,103 | 0 |
| NTES | 4,199 | 94,547 | 94,547 | 94,547 | 94,507 | 40 |
| RailYatri | 4,224 | 94,253 | 16 | 11,762 | 13 | 26 |
| eRail | 5,240 | 115,467 | 115,467 | 25,220 | 115,428 | 39 |
| Consensus | 5,245 | 116,017 | 24,271 | 22,709 | 24,242 | 48 |

Counts refer to stop occurrences. The baseline counts absent coordinate components. The final count also includes rejected pairs and locations held for review, so it can increase. The directory contained 9,380 names, 9,166 locations and eight review entries. No platform numbers were inferred. The directory also held 24,007 provider train entries and 1,061 unavailable schedule records. Missing schedules remain unavailable.

## Endpoint and provider coverage

The audit used local SQLite records, adapter code, endpoint examples and offline tests. It did not validate current upstream availability or exhaust every possible provider response. The replay command above covers schedules. Other counts below came from the initial local inspection and separate fixture or snapshot checks.

| Endpoint | Sources and observations | Normalized output |
| --- | --- | --- |
| train-information | Five individual sources above, first success and Consensus | Flat train fields, numeric day, distanceKm, travelMinutes and haltMinutes, null terminal times, string platformNumber |
| train-by-number, trains-by-name, trains-by-category, train-autocomplete | Local directory and indexed schedules from the five sources, including provider-specific search where supported | Train identity and weekday lists where supplied, separate saved schedule summaries |
| station-timetable | NTES 13,647 boards, RailTribe, eTrain and ConfirmTKT two each, plus sequential and Consensus modes | Source and destination references, platform, class and running-day fields. Unknown station codes stay unknown |
| station-by-code, stations-by-name, station-autocomplete, station-location-on-map | 8,076 imported profiles, directory, location imports and review list | Shared station index with validated coordinates |
| station-amenities | 7,610 imported rows, 8,229 RailDrishti, 5,657 IRPSM and 15 zonal rows, plus local categories | Station identity added to counts and nullable flags |
| station-routes, trains-between-stations | Saved Consensus routes and journey filters | Ordered stops or segment results with separate train and station references |
| live-train-status | NTES timeline, RailYatri, RailTribe, WhereIsMyTrain and sequential results | Common route, position, halt flag, HH:mm clocks and signed minute delays. Original NTES event day labels remain available in the default view |
| live-station, live-train-map | One NTES board and one RailJournal snapshot | Normalized journey dates and station references. Original event and sweep timestamps remain available |
| train-history, average-train-delay | Three saved RailYatri journeys and local aggregates | Station index alongside dated observations and averages |
| pnr-status | IndianRailways, ConfirmTKT, PaytmTickets, eRail, redBus, Sequential and Consensus fixtures | Shared booking and current passenger fields, queue positions separated from unassigned berths. PNR and provider-specific details are omitted |
| seat-availability, train-fare | IndianRailways, ConfirmTKT and ixigo. Three saved calendars and seven quotes | Explicit provider, dated availability and consistent charge keys. Missing amounts are null and zero stays zero |
| reservation-chart | Two IRCTC chart snapshots | Station references for charting and berth segments. Partial results stay partial |
| coach-layout | One NTES, two EaseMyTrip and one TrainMate formation, plus local layouts | One-based ordered coaches with original providerPosition when supplied. Static layouts include sectionCount |
| cancelled-trains, fog-affected-trains | 66,894 NTES normalized status rows, 2,120 nonempty, plus winter schedule evidence | Journey and scan dates, station references and preserved disruption evidence |
