# API guide

[Home](../README.md) / API guide / [Operations](OPERATIONS.md)

Send `X-RailData-View: normalized` to use [normalized results and local enrichment](NORMALIZATION.md) on any v1 endpoint. Omit the header for the original response format.

Start the [local server](SETUP.md) to follow the links below. The [interactive reference](http://127.0.0.1:3000/api-docs) lists the current methods, parameters and response examples. Paths use the default loopback origin. Dates in examples illustrate the format. Choose a date within the endpoint's supported window or a published snapshot.

[Schedules](#schedules-and-train-search) | [Stations](#stations-and-journeys) | [Live data](#live-station) | [Bookings](#pnr-status) | [Disruptions](#train-exceptions)

- In the [Train information docs](http://127.0.0.1:3000/api-docs/train-information), select **Consensus**, **Seqential**, or one of the five individual providers. The route and code examples update with your selection. **Try in Playground** carries it over to the explorer. Click **Run request** to execute it.
- [Code examples](http://127.0.0.1:3000/playground#code-examples) show separate provider and error cards with cURL, JavaScript and Python requests alongside expected JSON. Green and red indicators show endpoint availability.

## Schedules and train search

### Train information and Train by number

These schedule routes use GET. The server listens on `127.0.0.1:3000`. Use five digits for the train number and preserve leading zeros. `00000` is invalid.

| Path | Behaviour |
| --- | --- |
| `/api/v1/train-information/request/{provider}/{trainNo}` | Choose `Consensus`, `Seqential` or an individual provider. |
| `/api/v1/train-information/database/{provider}/{trainNo}` | Read an unexpired response without refreshing it. Use Consensus for the persistent merged schedule. |
| `/api/v1/train-information/{trainNo}` | Compatibility alias for Consensus. |

For example, after saving an NTES response, try these routes. The middle command may contact providers.

```sh
curl http://127.0.0.1:3000/api/v1/train-information/database/NTES/12345
curl http://127.0.0.1:3000/api/v1/train-information/request/Seqential/12345
curl http://127.0.0.1:3000/api/v1/train-information/database/Consensus/12345
```

[Train by number](http://127.0.0.1:3000/api-docs/train-by-number) uses Default in the playground. `GET /api/v1/train-by-number/22824` reads the train directory and returns `success`, `data.query`, `data.count` and `data.trains`. Each train has `trainNo`, `trainName`, `daysOfRun` and `trainType`. Existing provider-specific URLs remain supported for both lookups.


Train information returns `data.trainInfo` and `data.route`. The [public field list](../RailData/src/api/v1/train-information/public.js) defines the exact shape. Missing scalar values can be null. The first arrival and last departure use `--`. Running days use seven bits starting on Monday.

Errors include `status`, `error.code` and `error.message`. Invalid inputs return 400. A missing stored schedule returns 404. Live requests can fail when an upstream service changes its page, rejects a request or times out.

Live provider names are `NTES`, `IndianRailways`, `RailYatri`, `ConfirmTKT` and `eRail`. Names are case-insensitive. Live access depends on provider availability and permission. This is an unofficial project. Verify journey details with the operator before travelling.

The [combiner](../RailData/src/common/trains/combine.js) selects the most common station sequence, then the most common distance within that group. Live Consensus breaks ties in IndianRailways, NTES, RailYatri, ConfirmTKT and eRail order. The Comparison tab follows the saved index priority and can include older provider observations. Compatible schedules fill missing fields and contribute travel classes. Repeated visits to a station are matched by occurrence. A combined schedule can contain conflicting source observations and is not a guarantee of current service.

[Train autocomplete](http://127.0.0.1:3000/api-docs/train-autocomplete) searches the internal directory without making provider requests. Use `GET /api/v1/train-autocomplete/208?count=5` for a number prefix or `GET /api/v1/train-autocomplete/puri` for a partial name. Typing and adjusting the suggestion count do not add usage or log entries. Submitting a search counts one unit per block of up to 10 returned trains. Each suggestion contains `trainNo` and `trainName`. The default limit is 10, adjustable from 1 to 100. [Trains by category](http://127.0.0.1:3000/api-docs/trains-by-category) reads the existing directory without contacting providers. Try `GET /api/v1/trains-by-category/jan-shatabdi?count=10`. Categories are case insensitive. The API groups equivalent type labels and returns distinct trains in number order. A supported category with no records returns an empty list. Unknown categories return HTTP 400. Count limits and usage match Trains by name.

### Trains by name and category

[Trains by category](http://127.0.0.1:3000/api-docs/trains-by-category) reads the existing directory without contacting providers. Try `GET /api/v1/trains-by-category/jan-shatabdi?count=10`. Categories are case insensitive. The API groups equivalent type labels and returns distinct trains in number order. A supported category with no records returns an empty list. Unknown categories return HTTP 400. Count limits and usage match Trains by name.

Run `npm run sync:trains` to populate the internal directory on a new installation. [Trains by name](http://127.0.0.1:3000/api-docs/trains-by-name) matches case-insensitive substrings and checks up to ten distinct train numbers by default in ascending order. Use `?count=1` through `?count=100`. Only directory matches with saved schedule details count. Each started block of ten successes counts as 1× API usage. Zero successes cost zero. The `X-API-Usage` header reports the total. Encode spaces as `%20`.

| GET path | Behaviour |
| --- | --- |
| `/api/v1/trains-by-category/rajdhani?count=10` | Filter by the latest recorded train type. |
| `/api/v1/trains-by-name/bbs` | Search across the directory using available schedules. |

Each result includes `trainNo`, `trainName`, `daysOfRun`, `trainType`, `sourceDeparture`, `travelMinutes` and `scheduleFetchedAt`. Missing details are null. An unmatched query returns an empty list. The playground offers only Default for this lookup.

## Stations and journeys

[Stations by name](http://127.0.0.1:3000/api-docs/stations-by-name) searches full or partial station names in the station directory. Try `GET /api/v1/stations-by-name/new%20delhi?count=5`. The search ignores case and ranks exact names before prefixes and other matches. The limit defaults to 10 and accepts 1–100. Each block of up to 10 returned stations counts as one usage unit. No matches return an empty `stations` array with zero usage.

[Station location on map](http://127.0.0.1:3000/api-docs/station-location-on-map) accepts an exact code such as `GET /api/v1/station-location-on-map/ASN`. The station database indexes coordinates from saved train routes. The local coordinate import also uses [DataMeet Railways](https://github.com/datameet/railways) (CC0), [Wikidata](https://www.wikidata.org/wiki/Property:P5696) (CC0) and [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). The `station_location_imports` table records sources and import times. These local databases are excluded from Git. Unknown codes return 404. Known stations with missing coordinates or a pending `station_location_review` entry return HTTP 404 with `STATION_LOCATION_UNAVAILABLE`. Remove the review entry after verifying the location. The API makes no external requests. Selecting Show map in the preview loads OpenStreetMap in your browser.

[Station by code](http://127.0.0.1:3000/api-docs/station-by-code) accepts an exact code such as `GET /api/v1/station-by-code/ndls`. It returns the uppercase query, a count of one and a single entry in `data.stations` with `stationCode`, `stationName`, railway and division codes and names, state, district, city, category, station type, engineering section and verified `lat` and `lon`. Invalid codes return 400 and unknown codes return 404. Only successful lookups count toward usage.

The optional read-only `database/station-by-code.db` supplements station lookups and missing amenity categories. Its `station_by_code` table stores `station_code` and JSON `data`. Missing or invalid details return `null`. Coordinates come from the map index and remain hidden during review.

[Station autocomplete](http://127.0.0.1:3000/api-docs/station-autocomplete) searches the station directory in `database/station-amenities.sqlite`. Try `GET /api/v1/station-autocomplete/NDLS` or `GET /api/v1/station-autocomplete/delhi?count=5`. Both station search endpoints return `stationCode`, `stationName`, `state`, `district` and `railway`. The limit defaults to 10 and accepts 1–100. Typing is free. Submitted requests count one unit per 10 results, rounded up. An empty directory returns no matches. Run `npm run sync:amenities` to populate it.

### Station timetable

[Station timetable](http://127.0.0.1:3000/api-docs/station-timetable) returns scheduled trains in time order. Try `GET /api/v1/station-timetable/request/NTES/ST`, replace NTES with Sequential or Consensus or append `?date=YYYY-MM-DD` for yesterday, today or tomorrow in IST. NTES supplies schedules and Hindi labels. Live Provider returns one source with missing values set to null. Sequential tries NTES, RailTribe, eTrain and ConfirmTKT until one succeeds. An explicit date restricts Sequential to dated boards. Consensus fills missing fields on matching NTES stops, using RailTribe as the base if NTES fails. Successful timetables are stored in `database/station-timetable.sqlite` for 24 hours per station, provider and IST journey date or weekly schedule. All three modes reuse these records. Weekly boards never add trains to a dated result. RailTribe supports today and tomorrow. eTrain and ConfirmTKT are weekly and do not accept dates. Each provider attempted costs one usage unit.

## Station amenities

[Rail Drishti](https://raildrishti.indianrailways.gov.in/raildrishti/raildrishtiv3/) supplies station facilities without an API key. Use [Station amenities](http://127.0.0.1:3000/api-docs/station-amenities) or `GET /api/v1/station-amenities/request/RailDrishti/ASN`. The short form is `/api/v1/station-amenities/ASN`. Codes start with a letter and accept up to five letters or digits. The independent provider cache is fresh for 24 hours. Use `/api/v1/station-amenities/database/RailDrishti/ASN` for stored results only. The station summary supplies 14 fields. [IRPSM passenger amenities reports](https://ircep.gov.in/IRPSM/JasperReportController?pamsRepSel=1&rName=PassAmen&rNumber=33&stnCodeRep=ASN) fill up to six gaps. Platform rows supply fan and lift totals. Water facilities count taps and hand pumps. The report also identifies food plazas, electronic train indication and parking. [Eastern Railway](https://older.indianrailways.gov.in/cris/uploads/files/1397642100012-PRS%20OFFICE.pdf) and [East Coast Railway](https://oldeastcoastrail.indianrailways.gov.in/uploads/files/1626842416935-BBS%20STN%20PDF_2.pdf) reports identify reservation counters at selected stations. These are published inventory figures and may be dated. A failed report lookup leaves the station summary available. Missing or invalid fields return `null`. Valid zero counts and `false` availability flags are preserved.

### Read a station snapshot

From RailData, run `npm run read:amenities -- ASN` to inspect `database/station-amenities.db` locally. The reader opens the file read-only, looks up `station_amenities.station_code`, and normalizes the JSON in `data`. It preserves zero and false. Unrecognized availability flags such as `"A"` become null. The inspection command never contacts a provider.

Station routes prefer the optional read-only `.db` snapshot, which is excluded from Git. When the snapshot or station is absent, they consult `station-amenities.sqlite`. The database-only route never contacts a provider. Live routes can refresh missing or expired cache entries.

## Trains between stations

[Search direct trains](http://127.0.0.1:3000/api-docs/trains-between-stations) with `GET /api/v1/trains-between-stations/HWH/GHY?via=NJP&date=2026-12-17`. Use distinct station codes in travel order. Both query parameters are optional. The date is the boarding day in India. Omitting it includes all weekly services. Results follow departure time and show segment distance, duration, classes and running days. Arrival day 1 is the boarding day.

Routes use the saved Consensus index in `database/train-consensus.sqlite` and fall back to the latest saved route for trains still awaiting indexing. Populating the train directory alone does not supply routes. Search makes no provider calls and does not check cancellations. A nonempty response costs one usage unit. No matches return an empty array and cost zero.

## Station routes

[Compare stopping patterns](http://127.0.0.1:3000/api-docs/station-routes) with `GET /api/v1/station-routes/HWH/BHP?via=BWN`. The optional `via` must be a scheduled stop between the endpoints. Add `&date=2026-12-17` to filter by boarding date in India. The API groups direct trains by the ordered stops on that segment, including repeat visits. Each train contributes its first matching segment. These are stopping patterns, not track geometry or connecting journeys.

The response reports `count` distinct routes and `totalTrains` unique trains. Each route includes the station sequence, train numbers and ranges for distance and travel time. Results sort by descending train count and then shortest duration. A nonempty result costs one usage unit. No matches return an empty list. Invalid filters return 400. A missing Consensus database returns 503. Populate it using the schedule commands below.

## Live station

`GET /api/v1/live-station/ST` requests the full eight-hour NTES arrivals and departures board. Use `GET /api/v1/live-station/ST?hours=1&minutes=30&to=BRC` to filter by onward station. Choose 1–8 hours and 0–59 minutes. At 8 hours, minutes must be zero. Shorter windows use the reported departure or terminal arrival in IST. Untimed trains remain on the full board. RailData stores each station and destination pair in `database/live-station.sqlite` and refreshes it every five minutes for 30 minutes after last use. Each successful call costs one unit, including an empty board.

Each arrival and departure uses the same NTES Live Station report for `actual`, `scheduled` and `delay` in IST. Check `estimated` before interpreting `actual` as confirmed. Journey boundaries use `SRC` and `DSTN`. Cancelled services have `cancelled: true`. The board retains `time`, `status`, `delayMinutes`, `platformEstimated`, `platformNumber`, `journeyDate`, `destination` and `count` alongside `platform`, `runDate`, `dest` and `totalTrains`.

Station names use the station directory. NTES classes take priority. Missing classes on active services can use a consensus schedule matching the train, route endpoints, station and published stop times. `classesSource` identifies the source. No schedule database supplies live times or delays.

## Live train map

[Live train map](http://127.0.0.1:3000/api-docs/live-train-map) accepts `GET /api/v1/live-train-map` without parameters. RailData syncs RailJournal every minute while running. The latest complete snapshot persists in `database/live-train-map.sqlite` and stays available while the next sync runs. After a failed refresh the API can serve the last complete snapshot for up to 15 minutes from the source sweep, with `data.stale` set to true. It returns 503 when no usable snapshot is available. Health shows the last and next sync times and a failure reason. Failures retry on the next one-minute cycle. Source timestamps may differ from server time by up to five minutes. All reported journeys are included, even without a mapped station. The map shows station locations. lastSweepAt is the source sweep time and lastChangedAt is the latest reported event time in IST. The Playground preview uses Leaflet and OpenStreetMap. [Rail Atlas](http://127.0.0.1:3000/rail-atlas) uses a self-hosted India-only Leaflet base map from [DataMeet](https://github.com/datameet/maps) and the Election Commission of India via [geoBoundaries](https://www.geoboundaries.org/countryDownloads), simplified from IND-ADM1-1811400 under [CC BY 2.5 India](https://creativecommons.org/licenses/by/2.5/in/). While visible, Rail Atlas listens to the same-origin event stream at `/rail-atlas/events`. Each notification identifies the latest sync revision. The browser immediately requests the map API when a new revision arrives, catches up after reconnecting, and polls every minute if streaming is unavailable. Selecting a journey loads its stored Consensus schedule and connects available stop coordinates. The line is schematic and positions are station reports.

## Live train status

[Live train status](http://127.0.0.1:3000/api-docs/live-train-status) accepts `GET /api/v1/live-train-status/request/Consensus/12345`. The short route `/api/v1/live-train-status/12345` defaults to NTES when enabled and Sequential otherwise. Sequential tries NTES when enabled, then RailYatri, WhereIsMyTrain, RailTribe, RedBus, eRail, RailRestro and RailJournal until one succeeds. Consensus queries the dated sources in parallel and picks the most corroborated status and exact station. It reports source agreement and disagreements under `locationAgreement`. Each provider attempt counts once. WhereIsMyTrain serves the latest undated timeline.

`route` is the existing flat station list. `groupedRoute` puts the intermediate stations after each scheduled stop in its `Intermediate` array. Both views preserve passed and upcoming stations. RailRestro supports today and yesterday. RailJournal reports only journeys in its active snapshot and can return a partial route with unknown halt types.

Optional `?date=YYYY-MM-DD` selects the origin date in India, today through four days ago. Explicit dates exclude WhereIsMyTrain. Times are IST. Positions are last reports. Missing values are null. NTES returns a station timeline with one-based current position, distance progress and bilingual names where available. Upcoming actual times are forecasts. Intermediate schedules are interpolated by distance. Completed journeys count the destination as passed and retain its current marker. Spot Your Train supplies the dated update time and coach formation alongside the full route. Unpublished coach fields are omitted. Missing coach positions return an empty array and unavailable update times return null. Other providers return a route with signed delays in minutes.

## Train history

[Train history](http://127.0.0.1:3000/api-docs/train-history) returns scheduled and reported arrival and departure times, signed delays in minutes and platform numbers for a completed journey. Use `GET /api/v1/train-history/12345?date=2026-12-15` with the origin date in IST. Omit the date for two days ago. RailYatri supplies recent journeys (today through four days ago). RailData stores completed results on demand in `RailData/database/train-history.sqlite`. Older dates require a previously saved journey. No forecasts are included. Missing observations are null. A missing or unfinished journey returns 404.

## Average train delay

[Average train delay](http://127.0.0.1:3000/api-docs/average-train-delay) accepts `GET /api/v1/average-train-delay/12345`. It reads all completed journeys saved for the train without contacting providers. Arrival and departure averages weight each recorded stop equally. Destination delay uses one final arrival per journey. Each average includes its observation count. Values are signed minutes rounded to two decimals, with early arrivals negative and missing readings excluded. No observations gives a null average. A train with no saved journeys returns 404.

## Coach layout

[Coach layout](http://127.0.0.1:3000/api-docs/coach-layout) supports standard seat maps such as `GET /api/v1/coach-layout/SL-72?seat=7`. For a train formation use `GET /api/v1/coach-layout/request/:provider/12010`. NTES returns dated coach positions with an optional `?date=YYYY-MM-DD`. EaseMyTrip returns coaches with seat map labels. TrainMate returns an ordered sequence. Each source is queried independently. Successful formations are cached in `database/coach-layout.sqlite` for 15 minutes per train and journey date on NTES and 24 hours per train on EaseMyTrip and TrainMate. Concurrent identical requests share a lookup. Seat maps are illustrative and do not show availability.

## PNR status

Send a JSON object with a single `pnr` field containing a ten-digit string to `POST /api/v1/pnr-status/request/Sequential`. Use `Content-Type: application/json`. Keep passenger identifiers out of URLs, issue reports and screenshots.

The [PNR playground](http://127.0.0.1:3000/playground?endpoint=pnr-status&mode=request) supports Sequential lookups. The server tries one provider at a time and returns the first successful response in that provider's format. It ranks providers by their most recent successful lookup time since startup, fastest first. Providers without timings follow the benchmark order by median response time (ConfirmTKT, eRail, Indian Railways, redBus). Each attempt counts once toward API usage.

[PNR Consensus](http://127.0.0.1:3000/playground?endpoint=pnr-status&mode=combined) accepts the same JSON body at `POST /api/v1/pnr-status/request/Consensus`. It queries all four providers concurrently and charges four units. It groups matching trains and passenger counts, checks journey dates and votes on each passenger's booking and current status. A tied booking identity returns HTTP 409. A tied status is null. The response lists contributing providers and flags disputed statuses. A single valid source can supply the result.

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

## Train exceptions

`GET /api/v1/cancelled-trains?date=2026-12-16` reads the saved results. Omit the date for today. The total counts distinct trains across all four categories. A train may appear in multiple categories. Full cancellations use `"cancelledSegment": "Full"`. Partial cancellations include the affected stations. The preview filters by disruption type, train and station. Check scan coverage and timestamps before relying on the results.

## Fog affected trains

`GET /api/v1/fog-affected-trains?date=2026-12-17` reads the published NTES exception scan for the journey start date (default today in IST). It groups explicitly fog-related disruptions by train and separately labels full cancellations matching the [2026–27 winter schedule](https://www.businesstoday.in/india/story/indian-railways-cancels-20-trains-reduces-26-services-for-winter-fog-2026-27-570257-2026-11-30). The dated list covers 46 train numbers and must be updated for later seasons. A schedule match does not establish observed weather. Coverage is partial even when the scan is complete. Missing reports return 404.
