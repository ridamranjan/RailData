# RailData

[Coach layout](http://127.0.0.1:3000/api-docs/coach-layout) supports standard seat maps such as `GET /api/v1/coach-layout/SL-72?seat=7`. For a train formation use `GET /api/v1/coach-layout/request/:provider/12010`. NTES returns dated coach positions with an optional `?date=YYYY-MM-DD`. EaseMyTrip returns coaches with seat map labels. TrainMate returns an ordered sequence. Each source is queried independently. Successful formations are cached in `database/coach-layout.sqlite` for 15 minutes per train and journey date on NTES and 24 hours per train on EaseMyTrip and TrainMate. Concurrent identical requests share a lookup. Seat maps are illustrative and do not show availability.

RailData provides Indian train schedules from five providers. Consensus combines their results into one timetable. The playground’s Comparison tab shows which sources supplied each field in the stored combination.

The [Node.js app](RailData/) supports **Train information** for full schedules, **Train by number** for summaries, **Trains by name** for name searches, **Trains by category** for train types and **Train autocomplete** for suggestions. Use **Station by code** for an exact lookup, **Stations by name** for a name search, **Station autocomplete** for suggestions and **Station amenities** for facilities. The playground lists 25 endpoints.

## PNR status

The [PNR playground](http://127.0.0.1:3000/playground?endpoint=pnr-status&mode=request) supports Sequential lookups. The server tries one provider at a time and returns the first successful response in that provider's format. It ranks providers by their most recent successful lookup time since startup, fastest first. Providers without timings follow the benchmark order by median response time (ConfirmTKT, MakeMyTrip, Paytm Tickets, eRail, Indian Railways, redBus). Each attempt counts once toward API usage.

[PNR Consensus](http://127.0.0.1:3000/playground?endpoint=pnr-status&mode=combined) accepts the same JSON body at `POST /api/v1/pnr-status/request/Consensus`. It queries all six providers concurrently and charges six units. It groups matching trains and passenger counts, checks journey dates and votes on each passenger's booking and current status. A tied booking identity returns HTTP 409. A tied status is null. The response lists contributing providers and flags disputed statuses. A single valid source can supply the result.

Each provider has its own response format in the [POST API](http://127.0.0.1:3000/api-docs/pnr-status). RailData keeps the PNR in the request body and bypasses SQLite, logs and saved playground state. Health checks use only `1234567890` for every PNR provider, Sequential and Consensus.

Sequential and Consensus prefer a valid booking. When no booking succeeds, an explicit missing-booking result takes precedence over provider errors. Health displays **OK** for a successful response or a confirmed missing test booking with `X-PNR-Result: not-found`. **Failed** includes incomplete replies, missing routes, timeouts and service errors. **Logged** shows a recent request separately from active checks. Hover over the status for HTTP details.

## Reservation chart

`GET /api/v1/reservation-chart/12345/HWH?class=3A&coach=B1` reads the [IRCTC reservation chart](https://www.irctc.co.in/online-charts/). Use the five-digit train number and boarding station. Optional `date` uses YYYY-MM-DD and defaults to today in India. Omit `chart` for the latest prepared chart or select `1` or `2`. A pending chart returns HTTP 422.

The response includes chart times in IST, charting stations, train composition and vacancies by class. A berth can have multiple vacant segments. Optional `class` filters details. Set `coach` to a coach code or `ALL` for current berth occupancy and quota segments. Occupancy is independent of the requested vacancy chart. Check `partial` and `unavailable` before interpreting missing data. Complete charts persist in RailData/database/reservations.sqlite across restarts until destination arrival. Expiry uses the train start date, scheduled destination day and time in IST, adjusted for any destination delay recorded at fetch time. Without a matching schedule, charts are served uncached. Latest-chart requests recheck a first chart after five minutes within an hour of charting-station departure or later. A failed refresh keeps the last complete chart until expiry. Temporary network failures and selected upstream errors receive one retry. The playground defaults to ALL for the occupancy map. Clear the coach field for vacancies only. See the [API docs](http://127.0.0.1:3000/api-docs/reservation-chart).

## Seat availability

`GET /api/v1/seat-availability/12345/HWH/GHY?class=3A&quota=GN` checks [Indian Railways Seat Availability](https://www.indianrail.gov.in/enquiry/SEAT/SeatAvailability.html) for a train and station pair. Class is required. Quota defaults to GN and the optional `date` uses YYYY-MM-DD, defaulting to today in India.

The response preserves the provider’s booking status for each returned date, including RAC and waitlist codes. An empty list means no dates were reported. Each successful lookup costs one unit. The server may request a manual CAPTCHA. Direct ConfirmTKT checks and Indian Railways prediction lookups share one calendar and in-flight request per journey. Each source expires independently. SQLite caches calendars for 60 seconds, or 15 seconds for Tatkal and Premium Tatkal. See [Seat availability docs](http://127.0.0.1:3000/api-docs/seat-availability) for examples.

## Train fare

`GET /api/v1/train-fare/12345/HWH/GHY?class=3A&quota=GN` requests an INR quote from [Indian Railways Fare Enquiry](https://www.indianrail.gov.in/enquiry/FARE/FareEnquiry.html). Supply a five-digit train number, boarding and destination codes and a required class. The optional quota defaults to GN. The optional `date` uses YYYY-MM-DD and defaults to today in India. See [Train fare docs](http://127.0.0.1:3000/api-docs/train-fare) for available codes.

The server uses the same manual CAPTCHA prompt as Indian Railways train information. A successful lookup counts as one request. SQLite caches normal quotes for 24 hours and Tatkal quotes for 15 minutes. Premium Tatkal and quotes with a positive dynamic charge expire after 5 minutes, including when a Tatkal surcharge also applies. The provider supplies the total and individual charges. Missing charges are null. The example amount in the playground is illustrative.

### Additional booking providers

Insert `request/ConfirmTKT/` or `request/ixigo/` before the train number on either route, for example `/api/v1/seat-availability/request/ConfirmTKT/12345/HWH/GHY?class=3A`. Both offer normal full-route GN fares only (omit date). ConfirmTKT supports GN and TQ seat calendars for route segments. ixigo calendars cover the full route under GN. Provider snapshots can be older than the server cache. Fare quotes are independent. Indian Railways seat calendars use ConfirmTKT estimates only for matching GN or TQ journeys, dates and booking categories (WL or RAC). Missing predictions are null. Calendar dates use YYYY-MM-DD. Provider estimates include predictionProvider, predictionFor and predictionExactMatch. When positions differ, the estimate applies to predictionFor and the official position remains unchanged. Closed statuses include NOT_AVAILABLE, REGRET, CANCELLED and BOOKING_CLOSED. The original status is in `rawStatus`, and `canBook` is an indication based on status, not a guarantee.

Both endpoints store successful responses in `RailData/database/reservations.sqlite` across restarts. The key includes endpoint, provider, train, route, class, quota and effective journey date. Identical concurrent requests on the same server share one provider lookup. Each successful API response still costs one unit. Failures are retried on the next request. Expiry starts when the lookup finishes and reads never extend it. Expired rows are purged on successful writes.

## Live station

`GET /api/v1/live-station/ST` requests the full eight-hour NTES arrivals and departures board. Use `GET /api/v1/live-station/ST?hours=1&minutes=30&to=BRC` to filter by onward station. Choose 1–8 hours and 0–59 minutes. At 8 hours, minutes must be zero. Shorter windows use the reported departure or terminal arrival in IST. Untimed trains remain on the full board. RailData stores each station and destination pair in `database/live-station.sqlite` and refreshes it every five minutes for 30 minutes after last use. Each successful call costs one unit, including an empty board.

Each arrival and departure uses the same NTES Live Station report for `actual`, `scheduled` and `delay` in IST. Check `estimated` before interpreting `actual` as confirmed. Journey boundaries use `SRC` and `DSTN`. Cancelled services have `cancelled: true`. The board retains `time`, `status`, `delayMinutes`, `platformEstimated`, `platformNumber`, `journeyDate`, `destination` and `count` alongside `platform`, `runDate`, `dest` and `totalTrains`.

Station names use the station directory. NTES classes take priority. Missing classes on active services can use a consensus schedule matching the train, route endpoints, station and published stop times. `classesSource` identifies the source. No schedule database supplies live times or delays.

## Live train map

[Live train map](http://127.0.0.1:3000/api-docs/live-train-map) accepts `GET /api/v1/live-train-map` without parameters. RailData syncs RailJournal every five minutes while running. The latest complete snapshot persists in `database/live-train-map.sqlite` and stays available while the next sync runs. Failed refreshes return 503 until a successful sync. Health shows the last and next sync times and a failure reason. A failed sync gets one early retry after a minute before the five-minute interval resumes. All reported journeys are included, even without a mapped station. The map shows station locations. lastSweepAt is the source sweep time and lastChangedAt is the latest reported event time in IST. Preview uses Leaflet and OpenStreetMap.

## Schedule sync in Health

Provider progress bars appear during active work. After a run, Health shows the outcome and next scheduled run. A partial run has processed its queue but still has failures. The last valid schedule remains available in storage when a replacement fails validation. NTES can resolve a code-only stop from a known station profile. ConfirmTKT routes start at zero kilometres.

## Live train status

[Live train status](http://127.0.0.1:3000/api-docs/live-train-status) accepts `GET /api/v1/live-train-status/request/NTES/12345`. The short route `/api/v1/live-train-status/12345` defaults to NTES. Sequential tries NTES, RailYatri, WhereIsMyTrain and RailTribe in order until one succeeds. Each attempt counts once. NTES and RailYatri include pass-through stations. RailTribe reports scheduled halts. WhereIsMyTrain uses the latest undated timeline from [whereismytrain.org.in](https://whereismytrain.org.in/status/22828-22828-puri-weekly-sf-express), which may be partial.

Optional `?date=YYYY-MM-DD` selects the origin date in India, today through four days ago. Explicit dates exclude WhereIsMyTrain. Times are IST. Positions are last reports. Missing values are null. NTES returns a station timeline with one-based current position, distance progress and bilingual names where available. Upcoming actual times are forecasts. Intermediate schedules are interpolated by distance. Completed journeys count the destination as passed and retain its current marker. Spot Your Train supplies the dated update time and coach formation alongside the full route. Unpublished coach fields are omitted. Missing coach positions return an empty array and unavailable update times return null. Other providers return a route with signed delays in minutes.

## Train history

[Train history](http://127.0.0.1:3000/api-docs/train-history) returns scheduled and reported arrival and departure times, signed delays in minutes and platform numbers for a completed journey. Use `GET /api/v1/train-history/12345?date=2026-12-15` with the origin date in IST. Omit the date for two days ago. RailYatri supplies recent journeys (today through four days ago). RailData stores completed results on demand in `RailData/database/train-history.sqlite`. Older dates require a previously saved journey. No forecasts are included. Missing observations are null. A missing or unfinished journey returns 404.

## Average train delay

[Average train delay](http://127.0.0.1:3000/api-docs/average-train-delay) accepts `GET /api/v1/average-train-delay/12345`. It reads all completed journeys saved for the train without contacting providers. Arrival and departure averages weight each recorded stop equally. Destination delay uses one final arrival per journey. Each average includes its observation count. Values are signed minutes rounded to two decimals, with early arrivals negative and missing readings excluded. No observations gives a null average. A train with no saved journeys returns 404.

## Fog affected trains

`GET /api/v1/fog-affected-trains?date=2026-12-17` reads the published NTES exception scan for the journey start date (default today in IST). It groups explicitly fog-related disruptions by train and separately labels full cancellations matching the [2026–27 winter schedule](https://www.businesstoday.in/india/story/indian-railways-cancels-20-trains-reduces-26-services-for-winter-fog-2026-27-570257-2026-11-30). The dated list covers 46 train numbers and must be updated for later seasons. A schedule match does not establish observed weather. Coverage is partial even when the scan is complete. Missing reports return 404.

## Run the playground

On Windows with Node.js 22.13+ and npm installed, double-click [start.bat](start.bat) in the repository root. It checks dependencies, starts the current local code, replaces the previous server from this checkout and opens the playground in your default browser. **The launcher forcibly stops any remaining application blocking port 3000 after attempting a graceful restart.** Save work in any application using that port first. Keep the server window open while using the playground.

Install Node.js 22.13 or newer with npm. From a terminal, run

```sh
git clone https://github.com/ridamranjan/RailData.git
cd RailData/RailData
npm ci
npm start
```

The first directory is the checkout. The second contains [package.json](RailData/package.json). In Windows PowerShell, use `npm.cmd` if script execution is restricted.

Running `npm start` again replaces the running server from this checkout. Active requests have up to two seconds to finish. Plain `npm start` leaves other applications running and reports a port conflict. On Windows, `start.bat` passes `--replace-port` to stop conflicting listeners.

Open [the playground](http://127.0.0.1:3000/playground). Opening the page does not call providers. A fresh checkout has no saved trains.

1. Select **Train information** and **Live provider**. Choose **NTES**, enter `12345`, and click **Run request**.
2. Repeat with another provider to compare results. Each request uses only the selected provider.
3. Open **Comparison** to inspect train details and route stops. Green checks identify the selected source, amber highlights disagreements, and lavender marks missing values.
4. Select **Combined** in the explorer to inspect the public response. Combined merges the available results from five providers. If all fail, it returns an error. Comparison stays local and excludes expired records.

The playground also shows HTTP status, response time, JSON, a timetable preview and code snippets.

## Trains between stations

[Search direct trains](http://127.0.0.1:3000/api-docs/trains-between-stations) with `GET /api/v1/trains-between-stations/HWH/GHY?via=NJP&date=2026-12-17`. Use distinct station codes in travel order. Both query parameters are optional. The date is the boarding day in India. Omitting it includes all weekly services. Results follow departure time and show segment distance, duration, classes and running days. Arrival day 1 is the boarding day.

Routes use the saved Consensus index in `database/train-consensus.sqlite` and fall back to the latest saved route for trains still awaiting indexing. Populating the train directory alone does not supply routes. Search makes no provider calls and does not check cancellations. A nonempty response costs one usage unit. No matches return an empty array and cost zero.

## Station routes

[Compare stopping patterns](http://127.0.0.1:3000/api-docs/station-routes) with `GET /api/v1/station-routes/HWH/BHP?via=BWN`. The optional `via` must be a scheduled stop between the endpoints. Add `&date=2026-12-17` to filter by boarding date in India. The API groups direct trains by the ordered stops on that segment, including repeat visits. Each train contributes its first matching segment. These are stopping patterns, not track geometry or connecting journeys.

The response reports `count` distinct routes and `totalTrains` unique trains. Each route includes the station sequence, train numbers and ranges for distance and travel time. Results sort by descending train count and then shortest duration. A nonempty result costs one usage unit. No matches return an empty list. Invalid filters return 400. A missing Consensus database returns 503. Populate it using the schedule commands below.

## Schedule refresh and history

Run commands from `RailData/` after populating the train directory. Start with `npm run index:consensus` to build or repair the index from existing schedules without network requests.

| Command | Frequency (IST) | Sources |
| --- | --- | --- |
| `npm run sync:trains` | Monthly | Directory and missing routes |
| `npm run sync:schedules` | Every seven days | NTES, RailYatri, ConfirmTKT |
| `npm run sync:erail` | Calendar month | eRail |

Schedule jobs start automatically at the first IST midnight after registration or when next due. Health can start a due job immediately. Each provider starts with one worker and grows to three after batches without transient errors. Confirmed unavailable trains keep the current concurrency and are skipped for the rest of the run, including after restart. Temporary network and provider errors get one retry, respecting Retry-After. Each weekly run and resume checks the [official NTES train list](https://enquiry.indianrail.gov.in/mntes/javascripts/train_data.js) before requesting NTES schedules. Fresh results and confirmed unavailable checkpoints take precedence. Health includes directory skips in the unavailable count. Skips leave saved data and other providers untouched. If the list cannot be read or contains fewer than 10,000 distinct numbers, the sync checks individual schedules instead. NTES workers reuse separate in-memory sessions with fresh form tokens. Interrupted runs reuse schedules saved since the run’s IST start date. Health separates fresh successes, reused schedules, unavailable trains, pending retries and failures. Speed counts all completed lookup attempts, including retries. ETA accounts for queued retries and excludes reused schedules from throughput. These jobs can make thousands of requests. IndianRailways remains on demand.

`GET /api/v1/train-information/database/Consensus/12345` reads the saved result without provider calls. Select **Use saved Consensus** in the playground. Live Consensus continues to check five providers. The saved index chooses the most common station sequence and distance, breaking ties in NTES, RailYatri, ConfirmTKT, eRail, IndianRailways order. It combines class codes from schedules with matching endpoints. Data can remain older when providers fail. Classes describe a train and do not guarantee availability on a journey.

Each successful schedule write updates the index. The `history` table retains previous provider and merged payloads only when they change. Default directory lookups and searches use merged details. Station Timetable Consensus can fill missing classes and train type for matching stops without adding trains. Provider-specific timetable output is unchanged.

## Explore the API

- In the [Train information docs](http://127.0.0.1:3000/api-docs/train-information), select **Consensus**, **Seqential**, or one of the five individual providers. The route and code examples update with your selection. **Try in Playground** carries it over to the explorer. Click **Run request** to execute it.
- [Code examples](http://127.0.0.1:3000/playground#code-examples) shows separate provider and error cards with cURL, JavaScript and Python requests alongside expected JSON. Green and red indicators show endpoint availability.
- [Logs](http://127.0.0.1:3000/logs) shows seven or fourteen days of activity in IST. Seqential tries IndianRailways, NTES, ConfirmTKT, eRail and RailYatri in order until one succeeds. Name searches count successful batches. Other Seqential routes count attempted lookups. Each Consensus request counts as five lookups, including failed lookups. Expand its history row to see each provider’s status and duration. Stored train information and number lookups count once. RailData saves sanitized paths, timestamps, statuses and timings in `RailData/database/requests.sqlite`. Old rows are removed on the next logged request after 14 days.
- To use another port, run `npm start -- --port=3001` and adjust the links accordingly.

## Station amenities

[Rail Drishti](https://raildrishti.indianrailways.gov.in/raildrishti/raildrishtiv3/) supplies station facilities without an API key. Use [Station amenities](http://127.0.0.1:3000/api-docs/station-amenities) or `GET /api/v1/station-amenities/request/RailDrishti/ASN`. The short form is `/api/v1/station-amenities/ASN`. Codes start with a letter and accept up to five letters or digits. The independent provider cache is fresh for 24 hours. Use `/api/v1/station-amenities/database/RailDrishti/ASN` for stored results only. The station summary supplies 14 fields. [IRPSM passenger amenities reports](https://ircep.gov.in/IRPSM/JasperReportController?pamsRepSel=1&rName=PassAmen&rNumber=33&stnCodeRep=ASN) fill up to six gaps. Platform rows supply fan and lift totals. Water facilities count taps and hand pumps. The report also identifies food plazas, electronic train indication and parking. [Eastern Railway](https://older.indianrailways.gov.in/cris/uploads/files/1397642100012-PRS%20OFFICE.pdf) and [East Coast Railway](https://oldeastcoastrail.indianrailways.gov.in/uploads/files/1626842416935-BBS%20STN%20PDF_2.pdf) reports identify reservation counters at selected stations. These are published inventory figures and may be dated. A failed report lookup leaves the station summary available. Missing or invalid fields return `null`. Valid zero counts and `false` availability flags are preserved.

### Read a station snapshot

From RailData, run `npm run read:amenities -- ASN` to inspect `database/station-amenities.db` locally. The reader opens the file read-only, looks up `station_amenities.station_code`, and normalizes the JSON in `data`. It preserves zero and false. Unrecognized availability flags such as `"A"` become null. The inspection command never contacts a provider.

Station routes prefer the optional read-only `.db` snapshot, which is excluded from Git. When the snapshot or station is absent, they consult `station-amenities.sqlite`. The database-only route never contacts a provider. Live routes can refresh missing or expired cache entries.

### Import station amenities

Run `npm run sync:amenities` from RailData to populate `database/station-amenities.sqlite`. The first run combines the [NTES](https://enquiry.indianrail.gov.in/mntes/) and [eRail](https://erail.in/) directories by station code. Add `-- --refresh` to update that list. The import writes each source separately, skips recent successes and confirmed missing results, and retries incomplete lookups on the next run. Use `npm run sync:amenities -- --source=irpsm` to resume just the report import. All sources share one monthly refresh limit, including single-source runs. A full pass can take hours.

The `station_amenities_latest` view contains the latest 25-field JSON payload for each station with data and source timestamps in Unix milliseconds. It retains the last successful records even when they are older than the HTTP cache. A [Railway Board classification annexure](https://railduniya.in/wp-content/uploads/2024/09/newcategorisationletter20242510920242762238.pdf) provides the 2023–24 station category only when no current source reports one. A classification alone does not verify any facility. Use `station_directory` for all known station codes and `station_sync` for per-source outcomes. A missing report does not establish that a facility is absent.

## Train lookup APIs

[Station timetable](http://127.0.0.1:3000/api-docs/station-timetable) returns scheduled trains in time order. Try `GET /api/v1/station-timetable/request/NTES/ST`, replace NTES with Sequential or Consensus or append `?date=YYYY-MM-DD` for yesterday, today or tomorrow in IST. NTES supplies schedules and Hindi labels. Live Provider returns one source with missing values set to null. Sequential tries NTES, RailTribe, eTrain and ConfirmTKT until one succeeds. An explicit date restricts Sequential to dated boards. Consensus fills missing fields on matching NTES stops, using RailTribe as the base if NTES fails. Successful timetables are stored in `database/station-timetable.sqlite` for 24 hours per station, provider and IST journey date or weekly schedule. All three modes reuse these records. Weekly boards never add trains to a dated result. RailTribe supports today and tomorrow. eTrain and ConfirmTKT are weekly and do not accept dates. Each provider attempted costs one usage unit.

Open [Health](http://127.0.0.1:3000/health) to refresh due syncs, see progress and next runs in IST, or check API endpoints individually or together. Logged results cover the last 24 hours. Manual checks use normal API routes and count toward API usage.

Run all checks waits 1, 2, 4, 8, 16, 32 and then 60 minutes between manual runs. Stopping a run also starts the cooldown. Individual checks stay available between runs. The browser shares the timer across tabs and reloads. Health runs all checks automatically after an hour without a full run and resets the manual counter. If the page was closed, an overdue refresh runs when it reopens.

The server syncs the current IST day's NTES timetable for every station in the directory at midnight IST or on startup if due. If a scan is still running at midnight, the next scan waits until it finishes. The Health page refresh button and `npm run sync:timetable` share this limit. Three workers reuse fresh entries, retry transient failures once and resume interrupted scans using saved timetables. Other providers and dates remain available on demand. Populate an empty station directory with `npm run sync:amenities`.

[Stations by name](http://127.0.0.1:3000/api-docs/stations-by-name) searches full or partial station names in the station directory. Try `GET /api/v1/stations-by-name/new%20delhi?count=5`. The search ignores case and ranks exact names before prefixes and other matches. The limit defaults to 10 and accepts 1–100. Each block of up to 10 returned stations counts as one usage unit. No matches return an empty `stations` array with zero usage.

[Station location on map](http://127.0.0.1:3000/api-docs/station-location-on-map) accepts an exact code such as `GET /api/v1/station-location-on-map/ASN`. The station database indexes coordinates from saved train routes. The local coordinate import also uses [DataMeet Railways](https://github.com/datameet/railways) (CC0), [Wikidata](https://www.wikidata.org/wiki/Property:P5696) (CC0) and [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). The `station_location_imports` table records sources and import times. These local databases are excluded from Git. Unknown codes return 404. Known stations with missing coordinates or a pending `station_location_review` entry return HTTP 404 with `STATION_LOCATION_UNAVAILABLE`. Remove the review entry after verifying the location. The API makes no external requests. Selecting Show map in the preview loads OpenStreetMap in your browser.

[Station by code](http://127.0.0.1:3000/api-docs/station-by-code) accepts an exact code such as `GET /api/v1/station-by-code/ndls`. It returns the uppercase query, a count of one and a single entry in `data.stations` with `stationCode`, `stationName`, railway and division codes and names, state, district, city, category, station type, engineering section and verified `lat` and `lon`. Invalid codes return 400 and unknown codes return 404. Only successful lookups count toward usage.

The optional read-only `database/station-by-code.db` supplements station lookups and missing amenity categories. Its `station_by_code` table stores `station_code` and JSON `data`. Missing or invalid details return `null`. Coordinates come from the map index and remain hidden during review.

[Station autocomplete](http://127.0.0.1:3000/api-docs/station-autocomplete) searches the station directory in `database/station-amenities.sqlite`. Try `GET /api/v1/station-autocomplete/NDLS` or `GET /api/v1/station-autocomplete/delhi?count=5`. Both station search endpoints return `stationCode`, `stationName`, `state`, `district` and `railway`. The limit defaults to 10 and accepts 1–100. Typing is free. Submitted requests count one unit per 10 results, rounded up. An empty directory returns no matches. Run `npm run sync:amenities` to populate it.

[Train autocomplete](http://127.0.0.1:3000/api-docs/train-autocomplete) searches the internal directory without making provider requests. Use `GET /api/v1/train-autocomplete/208?count=5` for a number prefix or `GET /api/v1/train-autocomplete/puri` for a partial name. Typing and adjusting the suggestion count do not add usage or log entries. Submitting a search counts one unit per block of up to 10 returned trains. Each suggestion contains `trainNo` and `trainName`. The default limit is 10, adjustable from 1 to 100. [Trains by category](http://127.0.0.1:3000/api-docs/trains-by-category) reads the existing directory without contacting providers. Try `GET /api/v1/trains-by-category/jan-shatabdi?count=10`. Categories are case insensitive. The API groups equivalent type labels and returns distinct trains in number order. A supported category with no records returns an empty list. Unknown categories return HTTP 400. Count limits and usage match Trains by name.

Run `npm run sync:trains` to populate an empty directory.

### Trains by name

[Trains by category](http://127.0.0.1:3000/api-docs/trains-by-category) reads the existing directory without contacting providers. Try `GET /api/v1/trains-by-category/jan-shatabdi?count=10`. Categories are case insensitive. The API groups equivalent type labels and returns distinct trains in number order. A supported category with no records returns an empty list. Unknown categories return HTTP 400. Count limits and usage match Trains by name.

Run `npm run sync:trains` to populate the internal directory on a new installation. [Trains by name](http://127.0.0.1:3000/api-docs/trains-by-name) matches case-insensitive substrings and checks up to ten distinct train numbers by default in ascending order. Use `?count=1` through `?count=100`. Only directory matches with saved schedule details count. Each started block of ten successes counts as 1× API usage. Zero successes cost zero. The `X-API-Usage` header reports the total. Encode spaces as `%20`.

| GET path | Behaviour |
| --- | --- |
| `/api/v1/trains-by-category/rajdhani?count=10` | Filter by the latest recorded train type. |
| `/api/v1/trains-by-name/bbs` | Search across the directory using available schedules. |

Each result includes `trainNo`, `trainName`, `daysOfRun`, `trainType`, `sourceDeparture`, `travelMinutes` and `scheduleFetchedAt`. Missing details are null. An unmatched query returns an empty list. The playground offers only Default for this lookup.


### Train information and Train by number

All routes use GET. The server listens on `127.0.0.1:3000`. Use five digits for the train number and preserve leading zeros. `00000` is invalid.

| Path | Behaviour |
| --- | --- |
| `/api/v1/train-information/request/{provider}/{trainNo}` | Choose `Consensus`, `Seqential` or an individual provider. |
| `/api/v1/train-information/database/{provider}/{trainNo}` | Read an unexpired response without refreshing it. Use Consensus for the persistent merged schedule. |
| `/api/v1/train-information/{trainNo}` | Compatibility alias for Consensus. |

For example, after saving an NTES response, compare the stored and combined results locally with

```sh
curl http://127.0.0.1:3000/api/v1/train-information/database/NTES/12345
curl http://127.0.0.1:3000/api/v1/train-information/request/Seqential/12345
curl http://127.0.0.1:3000/api/v1/train-information/database/Consensus/12345
```

[Train by number](http://127.0.0.1:3000/api-docs/train-by-number) uses Default in the playground. `GET /api/v1/train-by-number/22824` reads the train directory and returns `success`, `data.query`, `data.count` and `data.trains`. Each train has `trainNo`, `trainName`, `daysOfRun` and `trainType`. Existing provider-specific URLs remain supported for both lookups.


Train information returns `data.trainInfo` and `data.route`. The [public field list](RailData/src/api/v1/train-information/public.js) defines the exact shape. Missing scalar values can be null. The first arrival and last departure use `--`. Running days use seven bits starting on Monday.

Errors include `status`, `error.code` and `error.message`. Invalid inputs return 400. A missing stored schedule returns 404. Live requests can fail when an upstream service changes its page, rejects a request or times out.

## Train exceptions

Run `npm run sync:exceptions` in RailData to save NTES calendars for today and the following two days in India. The next daily scan checks the new three-day window. Stored train dates are immutable, including on overlapping scans, so later changes from NTES will not be reflected. Run `node src/api/v1/cancelled-trains/database.js` to normalize existing scan data without network requests.

`GET /api/v1/cancelled-trains?date=2026-12-16` reads the saved results. Omit the date for today. The total counts distinct trains across all four categories. A train may appear in multiple categories. Full cancellations use `"cancelledSegment": "Full"`. Partial cancellations include the affected stations. The preview filters by disruption type, train and station. Check scan coverage and timestamps before relying on the results.

### Refresh schedule

Click the refresh icon on Health to run eligible syncs. If none are due, the icon spins briefly and no sync starts. The same limits apply to npm sync commands. Manual starts count even if interrupted. While the server is running, an interrupted or incomplete exception scan can resume twice on the same IST date, after one minute and then five minutes. Completed train checks are skipped. Health updates every five seconds during a sync. NTES checks use one to eight concurrent requests, slowing down on errors or slow responses. After standby the scanner drops stale requests, retries unfinished checks and resets its speed estimate. Speed uses up to 60 seconds of recent successful checks. The estimated finish time covers the current pass and excludes later retry passes. Exception progress counts successful train checks, amenities progress counts completed station lookups without errors, and train directory progress tracks the train numbers needing updated schedule details. India time determines the next eligible date. Exceptions and station timetables are due daily at midnight IST. Trains and amenities are due at midnight one calendar month after the last start, clamped to month end. The server stores start dates and outcomes in `database/sync-history.sqlite`. The Cancelled Trains playground and API publish new dates after all workers finish, including retries. Previously published dates remain available. A finished run with failed trains reports incomplete coverage. RailData removes exception data older than 30 past days on startup, at midnight IST and when the scanner runs.

## Providers and storage

Live provider names are `NTES`, `IndianRailways`, `RailYatri`, `ConfirmTKT` and `eRail`. Names are case-insensitive. Live access depends on provider availability and permission. This is an unofficial project. Verify journey details with the operator before travelling.

The IndianRailways adapter may require a manual CAPTCHA. Its optional local Python helper is excluded from the repository. Without the helper, a challenge cannot be completed. The other adapters and offline tests work independently.

Run `npm run sync:trains` to update the directory monthly. Health displays the processing rate and estimated finish time during the sync. The sync imports IndianRailways names and numbers, then fills running days, type, departure, travel minutes and schedule timestamps using RailYatri, NTES, ConfirmTKT and eRail as needed. Sync skips trains with a valid saved route regardless of the separate 24-hour live response expiry. A directory summary alone does not count as a route. After the first pass, sync waits one second, checks saved schedules again and retries unresolved numbers once. Successful routes are saved immediately. Unresolved trains remain eligible for the next sync. Both number and name lookups read the directory without provider calls, even after full schedules expire.

The first successful save creates `RailData/database/train-information.sqlite`. RailData keeps the latest successful result per train and provider, the parsed provider schedule and comparison metadata. Failed requests leave previous records intact. The live provider cache expires after 24 hours. Reads never extend that window. Saved Consensus and directory summaries remain available independently.

The [combiner](RailData/src/common/trains/combine.js) selects the most common station sequence, then the most common distance within that group. Live Consensus breaks ties in IndianRailways, NTES, RailYatri, ConfirmTKT and eRail order. The Comparison tab follows the saved index priority and can include older provider observations. Compatible schedules fill missing fields and contribute travel classes. Repeated visits to a station are matched by occurrence. A combined schedule can contain conflicting source observations and is not a guarantee of current service.

## Development

Run the offline Node.js tests from the directory containing `package.json`.

```sh
npm test
```

Tests use local fixtures, temporary databases and loopback HTTP servers. No live provider credentials are required. See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout and submission checks.

## License

See the [MIT license](LICENSE.md). External providers retain rights to their data.
