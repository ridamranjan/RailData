# Data refresh and operations

[Home](../README.md) / Operations / [API guide](API.md)

Run npm commands from `RailData/`. Times and date boundaries use India Standard Time (UTC+05:30). Bulk imports can take hours and contact thousands of provider URLs. Check the current job and last successful run before starting another import.

## Monitor the server

On a VPS with Node.js 22.13 or newer, run these commands from the repository root.

```sh
cd RailData
npm ci --omit=dev
node index.js
```

The VPS launcher listens on `127.0.0.1:3000` by default. Use `HOST` and `PORT` or pass `--host` and `--port` to override the listener. The launcher runs due syncs on startup and checks their schedules at each minute boundary. Exception scans and station timetables run daily, schedules run weekly, and trains, amenities and eRail run monthly. The live train map and recently used station boards follow their own refresh intervals. First-time schedule and eRail imports start at the first IST midnight after registration, once the train directory is available.

Keep the `RailData/database/` directory across deployments so the launcher can recover interrupted jobs and reuse saved checkpoints. Daily jobs pick up the current IST day after a date rollover. Data-backed checks use the SQLite files described in the [database guide](DATABASE.md).

Set `RAILDATA_DISABLE_NTES=1` in the server process environment when the host cannot reach NTES. This pauses the NTES exception and station-timetable imports. Historical data already saved remains on disk. Schedule and train directory syncs continue with the other providers. Live station switches to RailTribe and supports unfiltered boards in this mode. Live train status defaults to Sequential, and the live coach layout providers are EaseMyTrip and TrainMate.

With the VPS server running, use `node index.js --check` to run the dashboard's API checks from the terminal. Pass the same port and, when needed, the host used by the server. The command runs checks sequentially, prints each result and exits with status 1 if any check fails. Live checks can contact upstream providers.

### Run RailData with systemd

The unit assumes the checkout is at `/opt/railcheck` and Node.js 22.13 or newer is installed at `/usr/bin/node`. It listens on `0.0.0.0:15145` for the Wispbyte port allocation. Stop any manually launched RailData process using port 15145 before starting the unit. From the deployed checkout, install the application dependencies and the unit.

```sh
cd /opt/railcheck/RailData
npm ci --omit=dev
sudo useradd --system --user-group --home-dir /opt/railcheck/RailData --shell /usr/sbin/nologin raildata
sudo mkdir -p /opt/railcheck/RailData/database
sudo chown -R raildata:raildata /opt/railcheck/RailData/database
sudo install -m 0644 raildata.service /etc/systemd/system/raildata.service
sudo systemd-analyze verify /etc/systemd/system/raildata.service
sudo systemctl daemon-reload
sudo systemctl enable --now raildata.service
```

Reuse the `raildata` account if it already exists. For a different checkout or Node binary, update `WorkingDirectory` and `ExecStart` in the installed unit before verification. The service account needs read access to the application and dependencies, and write access to the database directory. The service starts at boot and retries failed exits after 10 seconds. A deliberate `systemctl stop` leaves it stopped.

```sh
systemctl status raildata.service
sudo journalctl -u raildata.service -f
```

If Wispbyte manages the process through a startup command, run `node index.js --host 0.0.0.0 --port 15145` from the `RailData/` directory in the panel. For either setup, use `node index.js --check --port 15145` from the same directory to check the running server.

Open [Health](http://127.0.0.1:3000/health) to refresh due syncs, see progress and next runs in IST, or check API endpoints individually or together. Logged results cover the last 24 hours. Manual checks use normal API routes and count toward API usage.

Run all checks waits 1, 2, 4, 8, 16, 32 and then 60 minutes between manual runs. Stopping a run also starts the cooldown. Individual checks stay available between runs. The browser shares the timer across tabs and reloads. Health runs all checks automatically after an hour without a full run and resets the manual counter. If the page was closed, an overdue refresh runs when it reopens.

Provider progress bars appear during active work. After a run, Health shows the outcome and next scheduled run. A partial run has processed its queue but still has failures. The last valid schedule remains available in storage when a replacement fails validation. NTES can resolve a code-only stop from a known station profile. ConfirmTKT routes start at zero kilometres.

### Request logs

[Logs](http://127.0.0.1:3000/logs) shows seven or fourteen days of activity in IST. Seqential tries IndianRailways, NTES, ConfirmTKT, eRail and RailYatri in order until one succeeds. Name searches count successful batches. Other Seqential routes count attempted lookups. Each live train information Consensus request counts as five lookups, including failed lookups. Expand its history row to see each provider’s status and duration. Stored train information and number lookups count once. RailData saves sanitized paths, timestamps, statuses and timings in `RailData/database/requests.sqlite`. Old rows are removed on the next logged request after 14 days.

## Train directory

Run `npm run sync:trains` to update the directory monthly. Health displays the processing rate and estimated finish time during the sync. The sync imports IndianRailways names and numbers, then fills running days, type, departure, travel minutes and schedule timestamps using RailYatri, NTES, ConfirmTKT and eRail as needed. Sync skips trains with a valid saved route regardless of the separate 24-hour live response expiry. A directory summary alone does not count as a route. After the first pass, sync waits one second, checks saved schedules again and retries unresolved numbers once. Successful routes are saved immediately. Unresolved trains remain eligible for the next sync. Both number and name lookups read the directory without provider calls, even after full schedules expire.

The first successful save creates `RailData/database/train-information.sqlite`. RailData keeps the latest successful result per train and provider, the parsed provider schedule and comparison metadata. Failed requests leave previous records intact. The live provider cache expires after 24 hours. Reads never extend that window. Saved Consensus and directory summaries remain available independently.

## Schedule refresh and history

Run commands from `RailData/` after populating the train directory. If schedules already exist, use `npm run index:consensus` to build or repair the index from existing schedules without network requests.

| Command | Frequency (IST) | Sources |
| --- | --- | --- |
| `npm run sync:trains` | Monthly | Directory and missing routes |
| `npm run sync:schedules` | Every seven days | NTES, RailYatri, ConfirmTKT |
| `npm run sync:erail` | Calendar month | eRail |

Schedule jobs start automatically at the first IST midnight after registration or when next due. Health can start a due job immediately. Each provider starts with one worker and grows to three after batches without transient errors. Confirmed unavailable trains keep the current concurrency and are skipped for the rest of the run, including after restart. Temporary network and provider errors get one retry, respecting Retry-After. Each weekly run and resume checks the [official NTES train list](https://enquiry.indianrail.gov.in/mntes/javascripts/train_data.js) before requesting NTES schedules. Fresh results and confirmed unavailable checkpoints take precedence. Health includes directory skips in the unavailable count. Skips leave saved data and other providers untouched. If the list cannot be read or contains fewer than 10,000 distinct numbers, the sync checks individual schedules instead. NTES workers reuse separate in-memory sessions with fresh form tokens. Interrupted runs reuse schedules saved since the run’s IST start date. Health separates fresh successes, reused schedules, unavailable trains, pending retries and failures. Speed counts all completed lookup attempts, including retries. ETA accounts for queued retries and excludes reused schedules from throughput. These jobs can make thousands of requests. IndianRailways remains on demand.

`GET /api/v1/train-information/database/Consensus/12345` reads the saved result without provider calls. Select **Use saved Consensus** in the playground. Live Consensus continues to check five providers. The saved index chooses the most common station sequence and distance, breaking ties in NTES, RailYatri, ConfirmTKT, eRail, IndianRailways order. It combines class codes from schedules with matching endpoints. Data can remain older when providers fail. Classes describe a train and do not guarantee availability on a journey.

Each successful schedule write updates the index. The `history` table retains previous provider and merged payloads only when they change. Default directory lookups and searches use merged details. Station Timetable Consensus can fill missing classes and train type for matching stops without adding trains. Provider-specific timetable output is unchanged.

## Station directory and amenities

Run `npm run sync:amenities` from RailData to populate `database/station-amenities.sqlite`. The first run combines the [NTES](https://enquiry.indianrail.gov.in/mntes/) and [eRail](https://erail.in/) directories by station code. Add `-- --refresh` to update that list. The import writes each source separately, skips recent successes and confirmed missing results, and retries incomplete lookups on the next run. Use `npm run sync:amenities -- --source=irpsm` to resume just the report import. All sources share one monthly refresh limit, including single-source runs. A full pass can take hours.

The `station_amenities_latest` view contains the latest 25-field JSON payload for each station with data and source timestamps in Unix milliseconds. It retains the last successful records even when they are older than the HTTP cache. A [Railway Board classification annexure](https://railduniya.in/wp-content/uploads/2024/09/newcategorisationletter20242510920242762238.pdf) provides the 2023–24 station category only when no current source reports one. A classification alone does not verify any facility. Use `station_directory` for all known station codes and `station_sync` for per-source outcomes. A missing report does not establish that a facility is absent.

## Station timetables

The server syncs the current IST day's NTES timetable for every station in the directory at midnight IST or on startup if due. If a scan is still running at midnight, the next scan waits until it finishes. The Health page refresh button and `npm run sync:timetable` share this limit. Three workers reuse fresh entries, retry transient failures once and resume interrupted scans using saved timetables. Other providers and dates remain available on demand. Populate an empty station directory with `npm run sync:amenities`.

## Exception scans

Run `npm run sync:exceptions` from the application directory to save NTES calendars for today and the following two days in India. The next daily scan checks the new three-day window. Stored train dates are immutable, including on overlapping scans, so later changes from NTES will not be reflected. Run `node src/api/v1/cancelled-trains/database.js` to normalize existing scan data without network requests.

Click the refresh icon on Health to run eligible syncs. If none are due, the icon spins briefly and no sync starts. The same limits apply to npm sync commands. Manual starts count even if interrupted. While the server is running, an interrupted or incomplete exception scan can resume twice on the same IST date, after one minute and then five minutes. Completed train checks are skipped. Health updates every five seconds during a sync. NTES checks use one to eight concurrent requests, slowing down on errors or slow responses. After standby the scanner drops stale requests, retries unfinished checks and resets its speed estimate. Speed uses up to 60 seconds of recent successful checks. The estimated finish time covers the current pass and excludes later retry passes. Exception progress counts successful train checks, amenities progress counts completed station lookups without errors, and train directory progress tracks the train numbers needing updated schedule details. India time determines the next eligible date. Exceptions and station timetables are due daily at midnight IST. Trains and amenities are due at midnight one calendar month after the last start, clamped to month end. The server stores start dates and outcomes in `database/sync-history.sqlite`. The Cancelled Trains playground and API publish new dates after all workers finish, including retries. Previously published dates remain available. A finished run with failed trains reports incomplete coverage. RailData removes exception data older than 30 past days on startup, at midnight IST and when the scanner runs.

## Live snapshots

The server starts live station and nationwide map updates when it begins listening. See [live station](API.md#live-station) and [live train map](API.md#live-train-map) for the available data and failure behavior. Use Health to check the last sweep before interpreting an empty or stale result.
