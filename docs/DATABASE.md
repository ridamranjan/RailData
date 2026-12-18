# RailData database architecture and performance

[Architecture](ARCHITECTURE.md) · [Operations](OPERATIONS.md) · [API](API.md) · [Normalization and provider coverage](NORMALIZATION.md)

[History validation code](../RailData/test-support/history-pilot/validation.js) · [Production decision](#production-decision) · [Storage experiments](#storage-experiments-and-deferred-changes) · [Phase 2 findings](#phase-2-findings-and-ownership) · [ERD](#data-flow-and-logical-erd) · [Module map](#module-endpoint-and-storage-map) · [Storage](#duplication-and-storage-measurements) · [Benchmarks](#phase-2-query-results) · [Rollback](#release-rollback-and-approvals) · [Data dictionary](#physical-data-dictionary)

## Production decision

**Project closed · 18 December 2026 · NO-GO for history compression.** Keep all 14 SQLite databases and the existing JSON TEXT storage, including `train-consensus.sqlite` → `history.payload`. The provider save still archives superseded documents in the same attached transaction as the provider and Consensus updates. No migration or rollback is required. Schema, indexes, journal modes, durability, cache lifetimes, retention and provider precedence are unchanged.

The retained [Phase 1 read paths](#phase-1-benchmark-and-validation) batch missing board details, reuse a station directory snapshot for timeline fallback and avoid unnecessary schedule sorting. The [Phase 2 changes](#phase-2-query-results) reduce disruption coverage work, filter empty results before transfer, bound multi-provider reads by freshness and skip completed exception checkpoints. The tables below report local measurements and identify the synthetic cases.

### Storage experiments and deferred changes

The [Phase 3 measurements](../.github/benchmarks/RESULTS.md) include the codec comparisons and rebuilt table sizes. Run `node .github/benchmarks/report.cjs` from the repository root to print the report from the recorded JSONL files without opening a database. The separate Phase 4 and final validation reports are absent from this checkout. The table below summarizes the recorded decisions.

| Earlier experiment on copies | Evidence | Disposition |
|---|---|---|
| Phase 3 document compression | 71,298 original documents across six workloads passed 641,682 compressed round trips. Rebuilt individual tables with selected Zstandard levels used 81.4% less space for public responses, 70.9% less for provider schedules, 74.5% less for Consensus schedules, 91.3% less for comparisons and 82.2% less for timetables. | Keep active TEXT. STRICT JSON checks, route substring matching, raw readers, fallback behavior and write costs make a storage change risky. These percentages apply to experimental tables individually. |
| Independent historical frames | Phase 3 framed DEFLATE level 6 reduced the history tree including its index by 78.0%. Phase 4 converted the entire Consensus file from 115.37 to 59.30 MiB including repacking. Reverse migration recovered 9,265 original and 203 new records in that pilot. | Retain the offline experiment. Avoid delta chains and cross-file references because recovery would depend on other records. The later validation used separate recovery fixtures. |
| NTES date aggregation | The covering index on `(start_date, checked_at)` reduced median query time from 23.17 to 3.02 ms but added 2.82 MiB and lowered simulated sync throughput from 1,335 to 1,187 rows/s. The date-only alternative took 18.27 ms and added 1.20 MiB. | Neither index was deployed. The isolated read advantage did not establish a net benefit for the complete workload. |
| Compaction | Repacking saved under 1% on each train file. The unmodified timetable copy reused 632 free pages during simulated growth without increasing file size. | No automatic VACUUM, pruning or retention changes. |

The [pilot utilities](../RailData/test-support/history-pilot/) and [regression tests](../RailData/tests/common/history-pilot.test.js) are offline only. The standalone audit and storage inspection utilities can decode mixed TEXT and BLOB history. Normal startup, API handlers and synchronization use the production TEXT path and do not load these tools.

## Scope and connection model

The 18 December 2026 inspection found **14 local SQLite files, 41 tables, two views and 46 index entries** under `RailData/database/`. Eleven indexes were explicitly named and 35 are SQLite key indexes, including the shared primary tree of `stops`. The files occupied **575,365,120 bytes** at the Phase 2 baseline, excluding WAL, shared memory and CSV reports. Each database was inspected in its own read transaction. No cross-file point-in-time snapshot is implied.

The observed runtime was Node.js 26.13.0 with SQLite 3.54.0, synchronous `node:sqlite` DatabaseSync connections, 4 KiB pages and user_version 0 throughout. The repository supports Node.js 22.13 or newer. No separate database server, remote database driver, environment-specific production store or ORM was identified in the application. External railway services supply HTTP data. Deployment-specific stores outside this checkout were not inspected. The application server accepts a databaseFile override. Tests use isolated temporary directories, custom filenames and in-memory handles. Some modules resolve sibling files from the supplied path. No additional package or database configuration is required for the changes here.

| File | Journal | Allocated KiB | Free pages |
| --- | --- | ---: | ---: |
| `coach-layout.sqlite` | DELETE | 24 | 0 |
| `live-station.sqlite` | DELETE | 76 | 11 |
| `live-train-map.sqlite` | DELETE | 1600 | 199 |
| `ntes-exceptions.sqlite` | WAL | 17960 | 0 |
| `requests.sqlite` | DELETE | 160 | 0 |
| `reservations.sqlite` | DELETE | 68 | 1 |
| `station-amenities.db` | WAL | 5356 | 0 |
| `station-amenities.sqlite` | WAL | 13032 | 0 |
| `station-by-code.db` | WAL | 2364 | 0 |
| `station-timetable.sqlite` | DELETE | 147944 | 5673 |
| `sync-history.sqlite` | DELETE | 36 | 0 |
| `train-consensus.sqlite` | DELETE | 118140 | 0 |
| `train-history.sqlite` | DELETE | 28 | 0 |
| `train-information.sqlite` | DELETE | 255092 | 0 |

WAL is enabled by the amenities and exceptions sync paths. Amenities sync also sets synchronous NORMAL on its connection. Other files retain their observed journal choices. Busy timeouts vary from 500 ms to 5 seconds where explicitly set. Some readers have no explicit timeout. The logs, reservation and formation caches can hold a connection for the server lifetime. Other modules open short-lived handles. The profile cache checks both the file and its WAL for change. The server owns an in-memory timetable handle in isolated mode. Requests sharing in-flight work use process-local maps, which cannot coordinate separate worker processes.

## Data flow and logical ERD

The diagram groups records by identity. Dotted edges represent logical matches without physical foreign keys. `TRAIN` and `STATION` represent conceptual identities. The imported aliases `PROFILE_FAILURE`, `AMENITY_FAILURE` and `IMPORTED_AMENITIES` refer to the two failed_stations tables and the .db amenities table. A code can exist in an import without a local profile. Snapshot payloads can reference many identities. The clocks and request events are independent of the entity graph.

```mermaid
erDiagram
    TRAIN ||..o{ train_directory : "train_no and provider"
    train_directory ||..o| train_information : "provider and train_no"
    train_directory ||..o| provider_schedules : "provider and train_no"
    TRAIN ||..o| train_comparisons : train_no
    TRAIN ||..o{ unavailable_schedules : train_no
    TRAIN ||..o| schedules : train_no
    schedules |o..o{ provider_schedules : merges
    TRAIN ||..o{ history : versions
    schedules ||..o{ stops : train_no
    STATION ||..o{ stops : code
    TRAIN ||..o{ train_history : journeys
    TRAIN ||..o{ coach_layout : formations
    TRAIN ||..o{ reservation_cache : "query in cache key"
    STATION }o..o{ reservation_cache : segments
    STATION ||..o| station_directory : code
    STATION ||..o| station_by_code : station_code
    STATION ||..o| PROFILE_FAILURE : station_code
    STATION ||..o| IMPORTED_AMENITIES : station_code
    STATION ||..o| AMENITY_FAILURE : station_code
    STATION ||..o| station_amenities : code
    STATION ||..o| station_categories : code
    STATION ||..o| raildrishti_amenities : code
    STATION ||..o| irpsm_amenities : code
    STATION ||..o| zonal_amenities : code
    STATION ||..o{ station_sync : "code and source"
    STATION ||..o| station_locations : code
    STATION ||..o| station_location_review : code
    STATION ||..o{ station_location_imports : provenance
    station_location_sync |o..o{ station_locations : watermark
    STATION ||..o{ station_timetable : station
    STATION }o..o{ boards : "station and filter"
    TRAIN }o..o{ boards : services
    TRAIN }o..o{ snapshot : positions
    STATION }o..o{ snapshot : reports
    TRAIN ||..o{ scan : candidate
    TRAIN ||..o{ train_status : observation
    exception_runs |o..o{ scan : start_date
    exception_runs |o..o| scan_speed : start_date
    scan }o..o{ train_status : "train and three-day window"
    train_status ||..o| normalized_status : "train_no and start_date"
    retained_dates |o..o{ normalized_status : publication
    runs ||..o| progress : name
    runs ||..o| schedule_status : name
    runs |o..o| timetable_clock : cadence
    runs |o..o| train_clock : cadence
    requests {
        INTEGER time
        TEXT path
        INTEGER status
    }
```

### Module, endpoint and storage map

Paths below are relative to `RailData/src`. Endpoint names refer to `api/v1/<name>/request.js` unless a different file is named. `server.js`, `server/routes.js` and `server/lookup.js` select handlers, pass cache handles and database paths, and manage shutdown. A database lookup can still initialize tables through an existing writable helper. The offline audit uses explicit read-only connections.

| Features and modules | Read path | Writes and lifecycle |
| --- | --- | --- |
| train-information, provider comparison, train-by-number, trains-by-name, train-autocomplete, trains-by-category | `common/trains/database.js`, `directory.js`, `projection.js` and `consensus.js` read train-information and train-consensus. Live cache entries expire after 24 hours. Persistent aliases, summaries and routes have independent lifetimes. | `sync/trains.js` imports aliases and identifies gaps. `sync/schedules.js` reads provider freshness and checkpoints unavailability. A provider save attaches Consensus and uses BEGIN IMMEDIATE for the response, alias, comparison, raw schedule, history, merged schedule and changed stops. Failed transactions close without committing. |
| station-routes, trains-between-stations | `common/trains/journeys.js` joins stops by train, reads candidate payloads and validates ordered segments, via and weekday. The latter endpoint can also rank provider routes missing from Consensus. | No journey writes. The route-only handler uses an in-memory query-only connection with the index attached. |
| station-by-code, stations-by-name, station-autocomplete | `common/stations/lookup.js`, `database.js`, `search.js` and `profiles.js` merge the directory and reviewed locations from station-amenities.sqlite with station-by-code.db profiles. | Read-only profile import and process cache. The two imported .db files and their failure ledgers have no application writer identified. |
| station-amenities | Its database.js reads station-amenities.db first. request.js checks source caches, categories and profiles. Direct provider entries have a 24-hour freshness check. | Saves successful supplements per source. `sync/amenities.js` loads station names, creates the latest view, updates source tables and station_sync. `common/provider/ZonalRailways/categories.js` imports categories in a transaction. |
| station-location-on-map | Its database.js reads review flags and newly fetched train_information payloads using the previous watermark, including equal timestamps. | BEGIN IMMEDIATE covers coordinate upserts and watermark movement. Import provenance and review records have no routine writer identified. |
| station-timetable | Its database.js reads a provider, station and date with a 24-hour age guard. Consensus can fill compatible fields via `common/trains/consensus.js`. | Provider results upsert and prune expired boards. `sync/timetable.js` traverses directory codes and calls the same handlers. |
| live-station | Its sync.js loads active boards and coalesces refreshes. response.js reads station profiles, directory names and missing classes from matching saved schedules. | Refresh interval five minutes, inactive cutoff 30 minutes. Stores successful boards and updates use time. |
| live-train-map | Its request.js reads RailJournal reports, train_directory, station profiles and locations. Its sync.js reads the saved snapshot. | Stores one successful sweep at id 1. One-minute cadence in the inspected working tree. |
| live-train-status | Its timeline.js reads local profiles, reviewed directory positions and latest NTES timetable translations. Other adapters normalize live replies. | No live journey persistence here. |
| train-history, average-train-delay | `common/trains/history.js` looks up a train and journey day, or iterates validated saved observations newest first. | History fetches missing journeys and inserts once. Averages are read-only. |
| seat-availability, train-fare, reservation-chart | `common/reservation-cache.js` keys on operation, provider and serialized journey. Shared calendar and route lookups have separate expiry. | Successful cache writes remove expired entries. Availability and route TTLs are 15 or 60 seconds. Fare TTLs are 5 minutes, 15 minutes or 24 hours. Chart expiry uses `reservation-chart/expiry.js`. |
| coach-layout, pnr-status | Static layouts need no storage. Live formations use `coach-layout/database.js`. PNR bypasses request logging and persistent booking storage. | NTES formation TTL is 15 minutes, other formations 24 hours. Successful formation writes prune expired rows. No PNR persistence. |
| cancelled-trains, fog-affected-trains | `cancelled-trains/request.js` reads published dates, status coverage and normalized events in one snapshot. Fog filtering adds winter evidence. | `sync/exceptions.js` maintains candidates, rates and completion. Raw rows, normalized rows and completion for a train commit together. `cancelled-trains/database.js` resolves station names and backfills gaps. publication.js retains boundary dates and prunes before the 30-day cutoff. |
| Logs, recent health, sync status and refresh | `monitoring/logs.js` serves recent activity. `refresh.js` inspects job clocks, progress, provider status, train imports, amenities checks and exception scans. | Request completion records sanitized metadata and prunes beyond 14 days. Refresh registers, claims, retries and completes jobs in sync-history. `server/lifecycle.js` starts maintenance. |
| Normalized view and audit | `server/request.js` delegates opted-in output to `common/normalized-view.js` for read-only directory and Consensus summaries. `audit.js` checks local files and optionally replays schedules. | Neither projection nor audit persists the enrichment. |

### Schema ownership

Creation SQL lives in the storage and sync modules above. There is no standalone migration runner in the inspected application. Existing compatibility code in `common/trains/directory.js` adds summary columns and backfills identities in a transaction. `monitoring/logs.js` adds missing provider and usage columns on open. Provider cache tables, indexes and views are also initialized lazily with IF NOT EXISTS. That pattern does not revise an existing view definition.

The two views use no separate storage. **published_exception_dates** derives start_date from completed runs or settled legacy scans, expands three service days, unions retained dates and requires normalized rows. **station_amenities_latest** joins the directory to categories and three provider tables by code. It returns code, name, category_reference_year, raildrishti_at, irpsm_at, zonal_at and a field-by-field JSON payload. RailDrishti has first priority, then IRPSM, then zonal values, with category fallback.

The snapshot table checks id = 1. The three strict document tables in train-information check JSON validity on payload, schedule and metadata respectively. No other explicit CHECK clauses were observed. Application validation remains necessary for shapes, identities and time windows.

## Phase 2 findings and ownership

**Inventory correction, 18 December 2026.** The earlier count of 13 was a reporting error. The inventory already contained **12 .sqlite files and two .db files**. Both station-amenities files are SQLite databases with different schemas and responsibilities. The earlier 575,348,736-byte scan already included all 14 files. The updated audit counts regular database files directly. CSV exports, WAL and shared-memory sidecars are excluded. The physical dictionary and file inventory use the Phase 2 starting snapshots at approximately 19:26 IST. Earlier benchmarks and their original observation counts remain labeled separately.

### Cross-database dependencies

Arrows describe how the application uses data. They do not imply cross-file SQL constraints. The train write transaction attaches train-consensus to train-information. Other links are mostly lookups, projections or job state. The [logical ERD](#data-flow-and-logical-erd) and [module map](#module-endpoint-and-storage-map) cover individual tables and handlers.

```mermaid
flowchart LR
    feeds[Provider schedules and directories] --> ti["train-information.sqlite"]
    ti -->|validated schedules| tc["train-consensus.sqlite"]
    tc -->|summary fields| search[Search and direct journeys]
    ti --> search
    ti -->|route coordinates| sa["station-amenities.sqlite"]
    station[Station providers and category imports] --> sa
    imported["station-amenities.db"] --> amenities[Facilities response]
    sa --> amenities
    profiles["station-by-code.db"] --> amenities
    profiles --> stations[Station lookup and map resolution]
    sa --> stations
    sa -->|codes| tt["station-timetable.sqlite"]
    tt -->|translations| status[Live train status]
    stations --> status
    tt --> board[Timetable and live station responses]
    tc -->|compatible classes| board
    stations --> board
    ntes[NTES] --> ls["live-station.sqlite"]
    ls --> board
    ntes --> ex["ntes-exceptions.sqlite"]
    sa -->|name resolution| ex
    ex --> reports[Disruption and fog reports]
    ti -->|identity| map["live-train-map.sqlite"]
    stations --> map
    railjournal[RailJournal] --> map
    rail[RailYatri history] --> hist["train-history.sqlite"]
    hist --> delay[History and averages]
    booking[Booking providers] --> res["reservations.sqlite"]
    formation[Formation providers] --> coach["coach-layout.sqlite"]
    jobs["sync-history.sqlite"] --> refresh[Refresh manager]
    refresh -->|job checkpoints| jobs
    refresh -->|dispatch| workers[Sync workers]
    workers --> ti
    workers --> sa
    workers --> tt
    workers --> ex
    routes[Logged API requests] --> logs["requests.sqlite"]
    logs --> health[Logs and recent health]
```

| Domain | Authority and persistence | Derived or temporary use |
| --- | --- | --- |
| Train identity and schedules | train-information holds provider aliases and provider_schedules for five sources. Preserve each provider and observation time. IndianRailways directory imports also supply identities. | train_information is a 24-hour public response cache. train_comparisons is derived metadata. train-consensus holds the persistent merged schedule, sources and stop index for saved reads. history is the authority for replaced versions. |
| Station identity and locations | station-amenities.sqlite supplies directory codes, names, categories, location pairs, provenance and review flags. station-by-code.db supplies imported profiles and administrative attributes. | Name and coordinate precedence varies by feature. Directory lookup applies review exclusions. The live map prefers valid profile coordinates before the directory. Review any disagreement before changing precedence. |
| Facilities | station-amenities.db is the preferred imported station snapshot. SQLite source tables preserve separate RailDrishti, IRPSM and zonal observations when the snapshot misses. | Provider cache age is 24 hours. Source merge and category fallback form one answer. Failure ledgers and per-source checks support diagnosis. |
| Station service and disruptions | The dated provider board is evidence for that station and day. NTES raw status is the observed disruption record. Scan windows and publication markers decide coverage. | Timetable is a cache, including weekly boards from eTrain and ConfirmTKT. Saved board translations can outlive the fresh-response window. normalized_status is a derived report array, including checked empty results. |
| Live and historical service | NTES supplies live-station boards, RailJournal supplies map positions and RailYatri supplies observed train-history journeys. | The board and map are transient snapshots. train-history is persistent and used for averages. A route schedule cannot establish actual running times. |
| Bookings and coach formation | The selected booking or formation provider supplies the result. PNR is outside persistent caches. | reservations and coach-layout are temporary lookup caches. Source, route, quota, class and date distinctions must survive any sharing. |
| Operations | sync-history is the orchestrator's last checkpoint, while the exceptions queue has its own counts. requests is the activity log for instrumented routes. | Neither proves a complete provider response history. Failure counts describe a particular run and can differ from current coverage. |

### Duplication and storage measurements

The offline [storage benchmark](../RailData/test-support/benchmark-storage.js) hashes UTF-8 documents with SHA-256, without changing field order, whitespace or nulls. Repeats count occurrences beyond the first in a column. Cross-column matches point to the first matching column. Byte totals are document lengths before SQLite overhead. Page allocations, free pages and unused space inside allocated pages are different measures and must not be added as independent savings.

| Document set | Rows | UTF-8 bytes | 95th percentile bytes | Largest bytes | Exact repeats within column |
| --- | ---: | ---: | ---: | ---: | ---: |
| Public train responses | 18,945 | 131,545,949 | 13,884 | 29,805 | 0 |
| Adapter schedules | 18,945 | 51,985,392 | 5,705 | 15,246 | 0 |
| Comparison metadata | 5,245 | 36,382,714 | 13,589 | 30,284 | 0 |
| Consensus schedules | 5,245 | 36,918,483 | 13,959 | 29,810 | 0 |
| Schedule history | 9,265 | 66,744,327 | 14,345 | 29,807 | 0 |
| Station timetables | 13,653 | 116,819,826 | 30,839 | 354,261 | 0 |

| Database | Table KiB | Separate index KiB | Free pages | Unused bytes inside allocated trees | Overflow pages |
| --- | ---: | ---: | ---: | ---: | ---: |
| train-information | 251,184 | 3,904 | 0 | 32,481,489 | 32,193 |
| station-timetable | 124,532 | 716 | 5,673 | 10,109,491 | 21,980 |
| train-consensus | 116,008 | 2,128 | 0 | 11,194,525 | 18,528 |

These dbstat measurements quantify page occupancy. They do not establish physical disk fragmentation. The timetable had 228 documents over 64 KiB, consistent with busy boards. The single nationwide map document was also over 64 KiB. No size cap or truncation was applied.

- **Schedule overlap.** No two provider rows in either train document column had identical bytes. Grouping by train number and ordered station code, arrival, departure and day produced 12,477 repeated observations beyond the first across 18,945 rows. Class, platform, name, distance and provenance can still differ. Among 420,345 stop occurrences there were 5,938 distinct code/name pairs. Replacing historical labels with a mutable current directory would change reconstruction. Comparison metadata contained no embedded records field.
- **Cross-file matches.** 4,975 public responses matched historical Consensus documents for the same train (35,117,003 bytes). Another 265 matched current Consensus (1,545,398 bytes). One adapter schedule matched an older provider version (2,151 bytes). These are separate roles and timestamps. A current response can expire or be replaced while the historical record must survive. Within history, 9,211 rows were Consensus, 35 RailYatri, 13 eRail and six NTES.
- **Board membership.** 271,434 board train rows represented 177,005 distinct station/train pairs. The 94,429 repeats ignore provider, date and visit order. Of those distinct pairs, 55,571 also existed in Consensus stops. Different coverage and temporal semantics rule out replacing one set with the other.
- **Station overlap.** 7,927 of 8,076 imported profiles joined the directory by code. Of these, 7,889 names agreed after trimming and uppercasing. Among 7,904 profiles with coordinates on both sides, 7,245 differed by less than 0.001 degrees on both axes. This is a comparison threshold, not evidence of geographic accuracy. Of 7,610 imported facilities, 7,580 joined the combined amenities view. None matched the full normalized field set exactly. Within each source, identical documents recurred 31 times in the import, 41 in RailDrishti, 355 in IRPSM and 14 in zonal data. Shared sparse attributes do not identify a station.
- **Other stores.** The 64,774 empty exception arrays account for 64,773 repeats, only 129,546 extra document bytes. Each row certifies a separate check. No within-column document repeats appeared in profile, journey history, coach, reservation, map, live board, source-list, job-provider or logged provider-detail fields. The tiny operational tables use independent job or time keys.

### Historical storage assessment

The benchmark compressed each history document separately with raw DEFLATE and verified the decompressed bytes against the original. A second in-memory experiment grouped versions by train and provider in history ID order. It kept 5,043 independently compressed bases, then encoded 4,222 middle differences with two four-byte common-prefix and suffix lengths. Every reconstructed document matched. The experiment did not modify a database.

| Representation | Document bytes | Trade-off |
| --- | ---: | --- |
| Existing UTF-8 | 66,744,327 | Direct JSON access and independent recovery |
| Independent DEFLATE | 11,926,770 | About 82.1% less document space. Random access remains independent. Requires a codec and compatible readers. |
| Previous-version patches | 7,823,794 | About 88.3% less document space. Requires chain links, verified bases, recovery checkpoints and additional reads. |

These Phase 2 document sizes exclude framing, SQLite pages, indexes and migration headroom. See the [later storage experiments](#storage-experiments-and-deferred-changes) for physical allocation and the final disposition.

### Cache lifecycle and synchronization

**Confirmed cache accounting.** The earlier 21,066 figure was 15,484 schedule responses + 5,577 timetable rows + four reservations + one formation. Rechecking at approximately 19:27 IST gave **21,061 expired and 11,553 within their time windows** across these four tables. Row counts change as the running application writes. Expiry is a read decision, not authorization to remove a record.

| Cache | In window | Expired | Treatment |
| --- | ---: | ---: | --- |
| Provider train responses | 3,464 | 15,481 | Strictly newer than the 24-hour cutoff, canonical UTC, no future timestamps, validated number and route. Saved provider_schedules and Consensus remain separate. |
| Station timetables | 8,076 | 5,577 | Keyed by provider, station and service date or weekly marker. Reject expired and future entries for fresh responses. Local translation lookup can use the last saved labels. |
| Reservation lookups | 9 | 3 | Require a valid shape and fetched_at ≤ now < expires_at. Preserve independent prediction and official calendars. |
| Formation lookups | 4 | 0 | Respect provider-specific lifetime, date scope and shape. |

The window counts do not guarantee semantic validity. Live station boards have a separate five-minute freshness rule and 30-minute inactivity cutoff. A map read may expose the last successful sweep while a new one is pending. Inspect lastSweepAt for actual source age. Source amenities have independent observed times and are separate from the imported snapshot. Preserve older evidence for route reconstruction, translations, coordinates, offline lookup and comparison. Expired transactional entries are candidates for existing write-time cleanup only. No new deletion, TTL, retry or retention policy was enabled. A future cleanup should first establish dependencies, monitor hit and miss counts by kind and verify bounded pruning on a copy.

| Operational issue | Confirmed evidence | What remains unknown and next action |
| --- | --- | --- |
| Timetable | December 18 job recorded 8,069 successes and 1,311 failures. The cache later contained 8,070 NTES stations for that date. Of 1,310 absent directory codes, 428 had prior-day boards and all 1,310 passed the code-format check. | The job only keeps aggregate failures. Provider absence, network errors and response validation cannot be separated retrospectively. Capture sanitized failure categories during a future authorized run. Preserve the present one-retry limit for transient failures. |
| Weekly schedules | The December 17 checkpoint splits 1,057 failures into 1,028 RailYatri and 29 ConfirmTKT. NTES recorded zero failures. Separate unavailable markers were 1,046 NTES and 15 ConfirmTKT. No unavailable key also had a saved provider schedule at inspection. | Current sync logic counts definitive misses as processed separately from transient failures. Do not infer the cause from stale totals. Review provider-specific failure codes before retrying. |
| Provider coverage | Among 5,245 directory numbers, saved counts were 5,240 eRail, 5,201 ConfirmTKT, 4,224 RailYatri, 4,199 NTES and 81 IndianRailways. Their in-window counts were 1, 32, 2, 3,427 and 2 respectively. | eRail has a separate job. IndianRailways is outside the three-provider weekly queue. Different coverage is expected. A saved but older schedule can remain useful. |
| Train 79601 | Three failed scan windows, 6, 6 and 9 attempts. All stored only Error. No corresponding local train_directory or train_status row. The exceptions queue comes from a separate national NTES list. | The generic error could represent a transport or parser problem. The missing local alias does not prove an invalid identifier. Preserve the queue and avoid manual replay. Capture safe error categories on a future approved run. |
| Station coordinates | 215 directory codes lacked locations, eight were under review, KARI was outside application bounds and JKDN had a location without a matching directory code. This leaves 9,156 usable directory pairs. | Validate identifiers and source provenance before correcting or importing any pair. |
| Map | The earlier 128 unmapped journeys belonged to a replaced snapshot. At 19:26:56 IST the stored sweep had 2,534 journeys and 2,419 mapped. Of 115 unmapped, 82 lacked a usable current station reference, 26 referenced codes outside the directory and seven lacked a pair inside it. | The single-row cache cannot reconstruct the previous 128. Missing and rejected incoming codes are indistinguishable after normalization. Upcoming coordinates cannot establish current positions. |

No provider was queried to diagnose these issues. The sync paths already reuse saved schedules, recheck jobs before fetch and coalesce some in-flight requests. Preserve those checks. Avoid blanket retries and retain successful last-known observations. The counts above describe operational coverage, not integrity violations.

### Phase 2 query results

Paired local tests used the same SQLite engine, database paths and parameters on both sides, one warm-up and median wall time. The December 18 report and individual SQL probes ran 15 repetitions. The train read test ran seven repetitions on the first 250 distinct directory numbers ordered by train number. All five published report dates returned matching serialized response hashes. The 250-train results also matched. A separate read-path experiment for a single provider regressed from 30.317 to 34.085 ms per batch, so its change was withdrawn.

| Implemented change | Before ms | After ms | Evidence |
| --- | ---: | ---: | --- |
| Whole December 18 disruption report | 54.437 | 32.209 | 40.8% lower median. Includes both changes below. |
| Count failed coverage only after verifying failed candidates | 26.561 | 10.163 | Same indexed date range and distinct temporary trees. A conditional NOT EXISTS primary-key probe replaces a left join for every candidate. |
| Count coverage separately and exclude empty arrays in SQLite | 10.632 | 3.781 | Same indexed date range, 433 documents transferred instead of 13,393. A covering count preserves all checked rows in the read transaction. |
| Multi-provider train reads | 43.855 | 36.021 | Same by_train index. A timestamp bound avoids returning expired JSON. The application rechecks freshness and identity after reading. |
| Resume an already completed exception scan | 13.061 | 0.799 | Synthetic in-memory fixture with 13,386 clean checkpoints and three service days each. The update now skips clean rows before the correlated status probe. SQLite reported zero qualifying updates instead of 13,386. |

The resume test measures statement latency in memory, not disk commit or provider time. No existing database was used for write benchmarking. An independent SQL comparison over the complete train directory measured 191.728 ms before and 118.454 ms with both time bounds. Only the conservative lower bound was deployed, with future values still rejected by the application. No index or additional materialized view was needed. The separate raw date aggregate still scans train_status. The [subsequent index trials](#storage-experiments-and-deferred-changes) left the existing indexes in place.

**Before and after storage.** The total stayed at 575,365,120 bytes. The [data dictionary](#physical-data-dictionary) reports starting sizes and counts. All individual index sizes were unchanged. Every table retained its allocation except snapshot, which went from 800 to 796 KiB and left one additional free page. Requests increased from 1,179 to 1,181 rows. Other table counts were unchanged. All 14 databases passed integrity_check in both passes. The read-only audit tool also reported 14 files, 41 tables, 46 indexes, two views and zero triggers. No application data was rewritten by the audit. Concurrent map and log activity prevents treating this as an atomic directory snapshot.

**Configuration and consolidation decision.** Fresh read-only connections reported synchronous 2 (FULL), cache_size −2000 (approximately 2,000 KiB), mmap_size 0 and busy_timeout 0 before caller-specific overrides. No sqlite_stat tables were found. Leave journal modes, page size, durability, cache, memory mapping and timeouts unchanged. PRAGMA optimize may write planner statistics. Evaluate it on a copy if data distribution shifts or plans regress. Avoid concurrent wide write transactions and keep provider waits outside write locks. Index order and query-plan details appear in [Query review](#query-review).

Retain the 14 files and the existing shared readers. Keep the train pair together for transaction and restore planning, keep the imported .db files independently replaceable, and isolate transient board, booking, logging and job writes from historical stores. Merging would couple writers and recovery without eliminating the observed field-level differences. Back up related files at a coordinated boundary. A shared data service or single schema would add migration and compatibility costs without demonstrated benefit here.

**Verification and rollback.** Run from RailData. The storage tool reads populated files and keeps its compression experiments in memory. No command below starts a provider sync. The 32 targeted tests passed, including mixed empty reports, overlapping failed scans, clean checkpoint reuse, stale errors and exact cache cutoffs. Lint passed for the touched JavaScript files.

```sh
node src/audit.js
node test-support/benchmark-storage.js
node --test "tests/api/v1/cancelled-trains/*.test.js" tests/api/v1/fog-affected-trains/request.test.js tests/api/v1/train-information/database.test.js tests/api/v1/train-information/request.test.js tests/api/v1/train-information/directory.test.js tests/common/schedules.test.js tests/common/train-directory-summary.test.js
```

Phase 2 changed the report reader, exception resume predicate, multi-provider read and offline inventory reporting. Roll back by redeploying the earlier versions of `api/v1/cancelled-trains/request.js`, `sync/exceptions.js`, `common/trains/database.js` and the audit tool and repeating the tests. No migration or reverse data conversion is required. A date index, compressed storage, data corrections, cleanup, consolidation, retention changes or bulk provider runs require separate approval. Follow [release and backup procedures](#release-rollback-and-approvals) before database changes.

## Phase 1 findings and decisions

No critical issue was confirmed by the checks below. They cover the current checkout and data shape, without establishing that every provider value is correct. Severity reflects the impact of the observed workload or the stated risk.

| Severity | Evidence and scope | Action |
| --- | --- | --- |
| HIGH, confirmed | An 80-row board with missing classes could open the Consensus file 80 times. A timeline missing profile coordinates could open the directory once per stop. Synchronous I/O occupies the Node request thread. | Fixed by a single indexed batch for eligible train numbers and a lazy directory snapshot per response. |
| MEDIUM, confirmed | Sync candidate selection sorted large JSON rows by fetch time and provider even though any valid route satisfies the check. | Removed only this sort and stopped scanning once all candidates are covered. The directory still determines output order. |
| MEDIUM, confirmed | One directory location falls outside the application's India bounds and is absent from the review list. A separate code in station_locations has no directory row. Of 9,380 directory codes, 215 lack a location row. Eight locations are flagged. | Keep review exclusions. Verify the source and code match before any correction. The standalone map lookup uses a wider geographic validity test than the directory reader. No row was corrected or removed. |
| MEDIUM, confirmed | Daily aggregate of train_status scans 66,894 rows. The leading key is train_no. Median of 21 prepared latest-day count/max probes was 10.81 ms. | The Phase 3 copy trials measured the storage and synchronization cost. No index added. |
| MEDIUM, potential | History already occupies 74,330,112 bytes before its index. Timetable has 5,673 free pages (22.16 MiB). History and train_history have no obvious age limit. A single snapshot cannot establish a growth rate. | Monitor monthly size, replacement frequency and page reuse. Do not discard history or compact on this evidence alone. |
| MEDIUM, potential | Concurrent sync, server and refresh processes can contend for one writer per file. Reads may block on rollbacks. Synchronous busy waits, repeated lazy DDL and a long initial backfill can increase tail latency. | Preserve the attached schedule transaction and current journaling. Observe busy errors and lock times before changing transaction scope or WAL settings. Keep offline benchmarking outside bulk sync windows. |
| LOW, confirmed | At inspection, 15,484 of 18,945 provider responses and 5,577 of 13,653 boards were at least 24 hours old. Four reservation rows and one coach row had expired. No expiry preceded or equaled its fetch. | Age checks reject stale responses. Cache cleanup is generally write-driven. Durable schedules, history and aliases serve separate purposes. No TTL changes or purge. |
| LOW, confirmed | Three failed scan entries, 1,061 provider/day unavailability markers and imported failure ledgers with 1,342 and 876 rows were present. No same-file failure code also had a successful import. | Treat as coverage and retry information. Do not replay providers in a database audit. |
| LOW, potential | An empty station_amenities table exists beside three active source tables in the .sqlite file. Import provenance, failure ledgers and some indexes have no routine application reader identified. | Confirm external consumers before retirement. No identical index key lists were found within a table. A snapshot cannot prove an index is unused. |

### Integrity, redundancy and operational safeguards

- Before and after the change, all **14** files returned ok from integrity_check. foreign_key_check returned no rows, but the schema declares no foreign keys. Logical checks are therefore essential. All 40 tables with primary keys had zero duplicate key groups and zero null key components. The unkeyed log had zero exact duplicate rows. No non-null values disagreed with the declared SQLite storage classes in the column scan. Checked JSON columns had no malformed documents.
- The schedule identity in public and provider JSON matched the key. Both directions of provider schedule and public response matching passed. Every public response had a provider alias. The sets of distinct provider train numbers and Consensus train numbers agreed. The stop index matched distinct JSON station/train pairs in both directions. The 116,017 stop occurrences collapse to 116,012 memberships, preserving repeated visits in JSON. Raw and normalized exceptions matched in both directions. Timetable station keys matched their documents. Progress rows had parent jobs.
- The 5,062 aliases missing schedule timestamps also lack summary timings. There were 5,465 null directory train types and two blank Consensus types. Three blank coach dates are intentional for undated providers. Many exception rows lack optional detail, including 60,514 without source and destination. These absences alone do not demonstrate corruption. No synthetic values were inserted.
- Public and adapter schedule representations contain 131,545,808 and 51,985,233 JSON characters respectively, with no identical pairs at the same key. Storing both costs space but supports public response fidelity and replay. History keeps older versions. Aliases and Consensus summary fields allow filtering without reparsing all documents. The index on stops serves two directions of lookup. Removing any of these requires a compatibility study.
- The per-file metadata, row counts, allocations and anomaly counts agreed across 12 files. Between snapshots, requests grew from 1,127 to 1,128 rows. The one-row map database grew from 1,436 to 1,592 KiB, with free pages rising from 160 to 197. These are active stores. The audit and benchmark opened existing files read-only. Measurements are not a byte-for-byte freeze of the application.
- Keep the database directory, WAL files and backups private to the service account. Bind lookup values and keep interpolated table and column names restricted to internal choices. Avoid recording raw requests, provider bodies or reservation keys in diagnostics. Logs store sanitized routes and may contain activity metadata. Confirm deployed file permissions and backup protection separately. No credentials or booking identifiers were needed for this work.

### Query review

| Query family | Observed plan or source pattern | Decision |
| --- | --- | --- |
| Candidate selection | Covering scan of directory_number for distinct ordered numbers. Old provider scan also used TEMP B-TREE FOR ORDER BY. New plan scans provider_schedules without a sorter. | Validate documents until each number is covered. A directory summary alone cannot satisfy this check. Date ordering for actual provider selection is unchanged. |
| Board enrichment | Schedules primary-key search for values from json_each with a list subquery. Each requested number appears once in the batch. | Skip cancelled and already classified rows. Match both endpoints and available scheduled times per visit, including duplicate train numbers. A batch retains candidate documents until the board is built. |
| Timeline and map | Timetable translation probe uses the provider, station and date primary key in reverse date order. Profile loading scans the import on cache invalidation. Map normalization batches train numbers. | Reuse the existing stationReader transaction for fallback lookups. The indexed latest-board translation probe still runs per stop. Measure real full routes before batching large timetable payloads. |
| Route and train search | Route join uses stops primary key, schedules primary key and covering stop_train. Numeric prefixes are bounded. Name infix searches use instr and scan. Category ranking and unmatched-schedule fallback use windows and may sort. | Keep search ordering, distinct aliases and result limits. An ordinary name index cannot satisfy arbitrary substring search. Preserve the fallback for partial indexes. Reassess search indexing if latency grows. |
| Station search and refresh | Directory filtering applies upper and instr before ranking and limiting. A second pass merges profile-only hits. Amenities sync builds source sets and checks the combined view. | Filtering and order affect search semantics. Avoid rewriting as prefix-only queries. Existing prepared statements and transaction batches cover imports. Profile the full sync before changing batching. |
| Exceptions and logs | Normalized day reads use the (start_date, train_no) key. Raw day aggregate scans. Scan coverage counts distinct trains over overlapping windows. Logs have by_time for recency and pruning. | A separate day index is pending. The raw and normalized orders support different access patterns. Keep the publication transaction and 30-day cutoff. |
| Point caches and jobs | Cache reads bind the complete key and freshness limits. Expiry indexes support pruning. Most job reads are key probes on tiny tables. Full-row reads remain in snapshot, board, amenities, job, directory and provider paths. | Narrowing SELECT * offers little where the payload or nearly every field is needed. Do not add covering indexes containing large JSON. Avoid extra connections on high-fanout paths first. |

## Phase 1 benchmark and validation

The paired run used the same local files, Node runtime, workload order and one untimed warm-up per case. Times exclude network requests. The board fixture takes the first 80 trains by number calling at HWH and omits classes. The synthetic timeline uses 80 ordered directory codes without profile coordinates as pass-through stops to isolate the fallback. The sync loop checks 18,945 saved documents against the directory without starting jobs. Median reduction is (before − after) / before. CPU is the total user and system time for the measured repetitions.

| Workload | Runs | Before median ms (range) | After median ms (range) | Median reduction | CPU ms before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Live station board | 21 | 13.661 (12.128–18.973) | 2.781 (2.363–4.867) | 79.6% | 281 → 62 |
| Timeline fallback | 21 | 44.908 (40.627–52.931) | 1.062 (0.861–1.730) | 97.6% | 921 → 15 |
| Sync selection | 5 | 346.179 (313.127–411.884) | 188.900 (187.144–220.948) | 45.4% | 1,718 → 1,000 |

The three serialized output digest prefixes agreed before and after (board 3d65ee2e508afba4, timeline aa973ded5b4593e8, sync 4f53cda18c2baa0c). The local unresolved set was empty. Separate temporary fixtures exercise nonempty results and invalid schedules. Peak process RSS was 126,100 KiB before and 121,996 KiB after. One pair is insufficient to infer a general memory improvement. Network and deployment timings may differ.

A separate baseline of 1,000 prepared timetable key probes took 90.29 ms for a populated key and 11.98 ms for a missing key. The log held 275 local and 213 live source labels among 493 provider events, leaving five other or absent labels. Local share among those two labels was 56.4%. Selective logging and failed live attempts prevent estimating a service-wide hit ratio. No write performance or production cache hit rate was inferred. Write paths were unchanged and intentionally not benchmarked against existing records.

Run these commands from RailData with populated local snapshots. The benchmark compares both candidate SQL loops in one read transaction and measures the currently installed board and timeline code. For a paired comparison, run the same harness against both revisions using equivalent snapshots. The benchmark's candidate query mirrors the selection loop so that it never calls the writable initializer.

```sh
node src/audit.js --replay
node test-support/benchmark-database.js
node --test "tests/api/v1/live-station/*.test.js" tests/api/v1/live-train-status/request.test.js tests/api/v1/train-information/database.test.js tests/api/v1/train-information/directory.test.js tests/api/v1/station-timetable/request.test.js tests/api/v1/trains-between-stations/request.test.js tests/api/v1/station-routes/request.test.js tests/common/train-directory-summary.test.js tests/common/schedules.test.js tests/common/normalized-view.test.js
```

The follow-up harness measured 2.445 ms for boards, 0.829 ms for timelines and 329.447 versus 167.629 ms for the two candidate loops. It asserted identical ordered candidate lists. **73 targeted tests passed**. The added cases cover one batch with duplicate, cancelled and already classified services, a reviewed station changing between requests, a mismatched document and an older valid route following a malformed one. Existing tests cover missing stores, expired responses, schedule imports, route ordering, timetable compatibility, live providers and recovery.

## Release, rollback and approvals

The Phase 1 change affects `api/v1/live-station/response.js`, `api/v1/live-train-status/timeline.js`, `common/trains/consensus.js` and `common/trains/database.js`. Only read paths changed in Phase 1. No schema, persisted data format, endpoint contract, cache policy or dependency changed. There is no migration to run or reverse. To roll back, redeploy the preceding application revision for these four modules together, restart the affected processes and repeat the targeted checks. No database restore is required for this code rollback.

Obtain explicit approval before any schema work, data correction, cleanup or production modification. For a future approved change, quiesce writers across related files, capture a consistent SQLite backup set including attached stores, validate on an isolated restore with integrity checks, key counts and sample reads, and record the baseline. Prepare a versioned forward migration and its inverse. Test both on the restored copy before deployment. For an approved date index the inverse would remove only the new index. For approved data corrections retain the original rows and a guarded inverse keyed by the expected new values. If rollback cannot safely preserve subsequent writes, stop and agree a recovery plan before proceeding.

## Physical data dictionary

The inventory covers 170 physical columns across 41 tables. The ERD uses two additional conceptual identities to show how the records relate across files.

The following inventory uses the Phase 2 baseline. Sizes are allocated KiB from SQLite dbstat and include overflow pages. Index entries show the name, key order and allocated KiB. Table storage excludes separate indexes. Database totals also include internal and free pages. A dash means no separate index. The primary tree of `stops` is included in the table size.

Column declarations follow physical order. **!** means required, **?** means SQLite permits null, **PK1** and **PK2** give key order, and **=** identifies an explicit default. Unmarked defaults are implicit NULL subject to constraints. An INTEGER PRIMARY KEY aliases the rowid and generates an ID when omitted. SQLite permits null in some ordinary TEXT primary keys. All listed primary keys are unique. No additional unique constraints, declared foreign keys or triggers were present. Index names beginning with `sqlite_autoindex` identify key enforcement.

`train_no` is text to preserve leading zeros. Station codes link across files. Dates distinguish a service day from a scan window or sync day. Numeric cache times use epoch milliseconds. Schedule fetch times use UTC text. `running_days` in the train summaries is a Monday-first mask, `source_departure` is a local clock and `travel_minutes` covers the entire service. Payload, schedule, metadata, sources and provider lists are serialized JSON where populated. `data` in the two imported files is also JSON.

### coach-layout.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `coach_layout` — Formation returned by the selected provider. NTES keys by journey date, others use an empty date. | 4 | 12 | `provider TEXT! PK1`<br>`train_no TEXT! PK2`<br>`journey_date TEXT! PK3`<br>`fetched_at INTEGER!`<br>`expires_at INTEGER!`<br>`payload TEXT!` | `coach_layout_expiry(expires_at)` 4<br>`sqlite_autoindex_coach_layout_1(provider,train_no,journey_date)` 4 |

### live-station.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `boards` — Board key for station and destination filter, last use, last fetch and serialized NTES board. | 1 | 24 | `id TEXT? PK1`<br>`used INTEGER?`<br>`fetched INTEGER?`<br>`payload TEXT?` | `sqlite_autoindex_boards_1(id)` 4 |

### live-train-map.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `snapshot` — Single latest successful nationwide sweep with start and completion times. | 1 | 800 | `id INTEGER! PK1`<br>`started INTEGER!`<br>`completed INTEGER!`<br>`payload TEXT!` | — |

### ntes-exceptions.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `exception_runs` — Day a scan window starts and its completion timestamp. | 2 | 4 | `start_date TEXT? PK1`<br>`finished_at TEXT?` | `sqlite_autoindex_exception_runs_1(start_date)` 4 |
| `normalized_status` — Public disruption array for a train and service date. An empty array is a checked result. | 66,894 | 2748 | `start_date TEXT? PK1`<br>`train_no TEXT? PK2`<br>`payload TEXT!` | `sqlite_autoindex_normalized_status_1(start_date,train_no)` 1812 |
| `retained_dates` — Published service days still covered after the original scan window ages out. | 0 | 4 | `start_date TEXT? PK1` | `sqlite_autoindex_retained_dates_1(start_date)` 4 |
| `scan` — Work queue per window and train with candidate name, attempt count, outcome and failure reason. | 40,111 | 1832 | `start_date TEXT? PK1`<br>`train_no TEXT? PK2`<br>`name TEXT?`<br>`state TEXT?`<br>`attempts INTEGER? = 0`<br>`error TEXT?` | `sqlite_autoindex_scan_1(start_date,train_no)` 1088 |
| `scan_speed` — Latest worker count, rate, backoff deadline and remaining work per scan window. | 2 | 4 | `start_date TEXT? PK1`<br>`updated INTEGER?`<br>`workers INTEGER?`<br>`rate REAL?`<br>`paused_until INTEGER?`<br>`remaining INTEGER?` | `sqlite_autoindex_scan_speed_1(start_date)` 4 |
| `train_status` — NTES observation for a service day. Includes endpoints, day mask, colour hints, status text and last check. | 66,894 | 8672 | `train_no TEXT? PK1`<br>`start_date TEXT? PK2`<br>`train_name TEXT?`<br>`source TEXT?`<br>`destination TEXT?`<br>`running_days TEXT?`<br>`status TEXT?`<br>`foreground TEXT?`<br>`background TEXT?`<br>`message TEXT?`<br>`checked_at TEXT?` | `sqlite_autoindex_train_status_1(train_no,start_date)` 1780 |

### requests.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `requests` — Sanitized route, HTTP status, elapsed milliseconds, optional provider timings and usage per logged request. | 1,179 | 132 | `time INTEGER?`<br>`path TEXT?`<br>`status INTEGER?`<br>`duration REAL?`<br>`providers TEXT?`<br>`usage_units INTEGER?` | `by_time(time)` 24 |

### reservations.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `reservation_cache` — Serialized kind, provider and query identify a fare, chart, route or availability response. | 12 | 52 | `cache_key TEXT? PK1`<br>`fetched_at INTEGER!`<br>`expires_at INTEGER!`<br>`payload TEXT!` | `reservation_expiry(expires_at)` 4<br>`sqlite_autoindex_reservation_cache_1(cache_key)` 4 |

### station-amenities.db

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `failed_stations` — Imported lookup failure category, HTTP result when available, diagnostic text, attempts and last failure time. | 1,342 | 140 | `station_code TEXT? PK1`<br>`error_category TEXT!`<br>`status_code INTEGER?`<br>`error_message TEXT!`<br>`failure_count INTEGER! = 1`<br>`last_failed_at TEXT! = CURRENT_TIMESTAMP` | `sqlite_autoindex_failed_stations_1(station_code)` 20 |
| `station_amenities` — Imported facility data keyed by station with its update timestamp. | 7,610 | 5092 | `station_code TEXT? PK1`<br>`data TEXT!`<br>`updated_at TEXT! = CURRENT_TIMESTAMP` | `sqlite_autoindex_station_amenities_1(station_code)` 100 |

### station-amenities.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `irpsm_amenities` — Latest IRPSM facilities supplement by station. | 5,657 | 3784 | `code TEXT? PK1`<br>`fetched INTEGER?`<br>`payload TEXT?` | `sqlite_autoindex_irpsm_amenities_1(code)` 76 |
| `raildrishti_amenities` — Latest RailDrishti facilities by station. | 8,229 | 5504 | `code TEXT? PK1`<br>`fetched INTEGER?`<br>`payload TEXT?` | `sqlite_autoindex_raildrishti_amenities_1(code)` 108 |
| `station_amenities` — Empty legacy-shaped cache in this snapshot. Active provider tables are separate. Ownership needs confirmation. | 0 | 4 | `code TEXT? PK1`<br>`fetched INTEGER?`<br>`payload TEXT?` | `sqlite_autoindex_station_amenities_1(code)` 4 |
| `station_categories` — Reference year and classification from zonal data. | 8,437 | 196 | `code TEXT? PK1`<br>`year TEXT?`<br>`category TEXT?` | `sqlite_autoindex_station_categories_1(code)` 108 |
| `station_directory` — Canonical directory name by station code. | 9,380 | 204 | `code TEXT? PK1`<br>`name TEXT?` | `sqlite_autoindex_station_directory_1(code)` 120 |
| `station_location_imports` — Import provenance, external identifier, matched label and candidate coordinates by code and import time. | 6,427 | 528 | `code TEXT! PK1`<br>`source TEXT!`<br>`source_id TEXT?`<br>`matched_name TEXT?`<br>`latitude REAL?`<br>`longitude REAL?`<br>`imported_at TEXT! PK2` | `sqlite_autoindex_station_location_imports_1(code,imported_at)` 264 |
| `station_location_review` STRICT — Codes withheld from directory coordinate results pending review. | 8 | 4 | `code TEXT! PK1` | `sqlite_autoindex_station_location_review_1(code)` 4 |
| `station_location_sync` — High-water timestamp for incremental route coordinate extraction. | 1 | 4 | `id INTEGER! PK1`<br>`checked TEXT!` | — |
| `station_locations` STRICT — Latest saved latitude and longitude pair per code, with source observation time. | 9,166 | 488 | `code TEXT! PK1`<br>`latitude REAL!`<br>`longitude REAL!`<br>`fetched_at TEXT!` | `sqlite_autoindex_station_locations_1(code)` 112 |
| `station_sync` — Latest outcome and check time per code and source, including known misses. | 28,129 | 904 | `code TEXT? PK1`<br>`source TEXT? PK2`<br>`status TEXT?`<br>`checked INTEGER?` | `sqlite_autoindex_station_sync_1(code,source)` 588 |
| `zonal_amenities` — Latest zonal reservations and amenities supplement. | 15 | 16 | `code TEXT? PK1`<br>`fetched INTEGER?`<br>`payload TEXT?` | `sqlite_autoindex_zonal_amenities_1(code)` 4 |

### station-by-code.db

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `failed_stations` — Imported lookup failure category, HTTP result when available, diagnostic text, attempts and last failure time. | 876 | 76 | `station_code TEXT? PK1`<br>`error_category TEXT!`<br>`status_code INTEGER?`<br>`error_message TEXT!`<br>`failure_count INTEGER! = 1`<br>`last_failed_at TEXT! = CURRENT_TIMESTAMP` | `sqlite_autoindex_failed_stations_1(station_code)` 16 |
| `station_by_code` — Imported station identity, administrative profile and optional coordinates. | 8,076 | 2160 | `station_code TEXT? PK1`<br>`data TEXT!`<br>`updated_at TEXT! = CURRENT_TIMESTAMP` | `sqlite_autoindex_station_by_code_1(station_code)` 108 |

### station-timetable.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `station_timetable` — Provider board keyed by station and journey-date discriminator. | 13,653 | 124532 | `provider TEXT! PK1`<br>`station TEXT! PK2`<br>`journey_date TEXT! PK3`<br>`fetched_at INTEGER!`<br>`payload TEXT!` | `timetable_expiry(fetched_at)` 216<br>`sqlite_autoindex_station_timetable_1(provider,station,journey_date)` 500 |

### sync-history.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `progress` — Latest job day, completed, total and failed counts, retries and next retry timestamp. | 5 | 4 | `name TEXT? PK1`<br>`day TEXT?`<br>`done INTEGER?`<br>`total INTEGER?`<br>`failed INTEGER?`<br>`retries INTEGER?`<br>`retry_at INTEGER?` | `sqlite_autoindex_progress_1(name)` 4 |
| `runs` — Refresh job key, active day, lifecycle state and worker process ID. | 6 | 4 | `name TEXT? PK1`<br>`day TEXT?`<br>`state TEXT?`<br>`pid INTEGER?` | `sqlite_autoindex_runs_1(name)` 4 |
| `schedule_status` — Schedule job registration time and serialized provider progress. | 2 | 4 | `name TEXT? PK1`<br>`registered TEXT?`<br>`providers TEXT?` | `sqlite_autoindex_schedule_status_1(name)` 4 |
| `timetable_clock` — Start marker for timetable cadence. | 1 | 4 | `id INTEGER! PK1`<br>`started INTEGER?` | — |
| `train_clock` — Start marker for directory cadence. | 0 | 4 | `id INTEGER! PK1`<br>`started INTEGER?` | — |

### train-consensus.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `history` — Superseded provider or Consensus document with original and replacement timestamps. | 9,265 | 72588 | `id INTEGER! PK1`<br>`train_no TEXT?`<br>`provider TEXT?`<br>`fetched_at TEXT?`<br>`replaced_at TEXT?`<br>`payload TEXT?` | `history_train(train_no,provider)` 232 |
| `schedules` — Merged schedule with source list, latest observation time and searchable summary. | 5,245 | 41632 | `train_no TEXT? PK1`<br>`payload TEXT!`<br>`sources TEXT!`<br>`fetched_at TEXT!`<br>`running_days TEXT?`<br>`train_type TEXT?`<br>`source_departure TEXT?`<br>`travel_minutes INTEGER?` | `sqlite_autoindex_schedules_1(train_no)` 80 |
| `stops` WITHOUT ROWID — Distinct membership of a train at a station. Visit order and repeated stops remain in schedule JSON. | 116,012 | 1788 | `code TEXT! PK1`<br>`train_no TEXT! PK2` | `stop_train(train_no)` 1816<br>`sqlite_autoindex_stops_1(code,train_no)` shared |

### train-history.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `train_history` — Saved journey and per-stop timing history for a train and service date. | 3 | 20 | `train_no TEXT? PK1`<br>`journey_date TEXT? PK2`<br>`payload TEXT!` | `sqlite_autoindex_train_history_1(train_no,journey_date)` 4 |

### train-information.sqlite

| Table and purpose | Rows | KiB | Columns | Indexes (KiB) |
| --- | ---: | ---: | --- | --- |
| `provider_schedules` STRICT — Provider-specific adapter schedule used to rebuild and compare routes beyond the response lifetime. | 18,945 | 65840 | `provider TEXT! PK1`<br>`train_no TEXT! PK2`<br>`fetched_at TEXT!`<br>`schedule TEXT!` | `by_provider_train(train_no)` 260<br>`sqlite_autoindex_provider_schedules_1(provider,train_no)` 432 |
| `train_comparisons` STRICT — Derived comparison metadata per train number. | 5,245 | 39492 | `train_no TEXT! PK1`<br>`metadata TEXT!` | `sqlite_autoindex_train_comparisons_1(train_no)` 76 |
| `train_directory` STRICT — Provider alias, identity update time and optional schedule summary with its own freshness timestamp. | 24,007 | 2636 | `provider TEXT! PK1`<br>`train_no TEXT! PK2`<br>`train_name TEXT!`<br>`updated_at TEXT!`<br>`running_days TEXT?`<br>`train_type TEXT?`<br>`source_departure TEXT?`<br>`travel_minutes INTEGER?`<br>`schedule_fetched_at TEXT?` | `directory_name(train_name,train_no)` 816<br>`directory_number(train_no)` 340<br>`sqlite_autoindex_train_directory_1(provider,train_no)` 596 |
| `train_information` STRICT — Public schedule response per provider and train with UTC retrieval timestamp. | 18,945 | 143180 | `provider TEXT! PK1`<br>`train_no TEXT! PK2`<br>`fetched_at TEXT!`<br>`payload TEXT!` | `by_schedule_fetch(fetched_at)` 664<br>`by_train(train_no)` 264<br>`sqlite_autoindex_train_information_1(provider,train_no)` 432 |
| `unavailable_schedules` — Latest sync day a provider reported the schedule unavailable. | 1,061 | 36 | `provider TEXT? PK1`<br>`train_no TEXT? PK2`<br>`sync_day TEXT!` | `sqlite_autoindex_unavailable_schedules_1(provider,train_no)` 24 |
