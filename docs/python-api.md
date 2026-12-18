# RailData Python schedule API (retired)

> These instructions apply to the former Python implementation. The current checkout contains the [Node.js application](../README.md). The commands below require the [historical source tree](https://github.com/ridamranjan/RailData/tree/0f83f9f).

The Python service exposes one railway endpoint, `GET /api/v1/trains/{number}/schedule`.
It reads a configured local timetable through the unified adapter and stores
versioned schedules with provenance in SQLite. The bundled test timetable is synthetic.

Run from the repository root in PowerShell using the existing virtual environment.

```powershell
$env:PYTHONPATH = "src"
$env:RAILDATA_TIMETABLE = "tests/fixtures/timetable.json"
.\.venv\Scripts\python.exe -m uvicorn raildata.api.app:app_from_env --factory --host 127.0.0.1
```

Open [the sample schedule](http://127.0.0.1:8000/api/v1/trains/01234/schedule)
or [the API documentation](http://127.0.0.1:8000/docs).

Set `RAILDATA_TIMETABLE` to a dataset you have permission to use. The file is
an object keyed by five-character train numbers. Each entry includes a schedule,
the source name, its license, and an optional observation timestamp. Times are
local IST. A day offset of zero means the first journey day. Missing events are
represented by null. See the [example timetable](https://github.com/ridamranjan/RailData/blob/0f83f9f/tests/fixtures/timetable.json).

`RAILDATA_DB` defaults to `data/raildata.sqlite3`.
`RAILDATA_SCHEDULE_TTL_SECONDS` defaults to 86400. The TTL controls when
RailData rereads the local timetable. The source's own freshness remains unknown.
If a configured timetable cannot be read after the TTL expires, the API can
serve the last stored schedule with an explicit stale label. A valid dataset
without the requested train returns HTTP 404.

The standard startup uses the local timetable. To select the live NTES transport
once an interface is approved, configure `RAILDATA_NTES_SCHEDULE_URL` as its HTTPS
GET URL template with one literal `{train_number}` in the path or query. The
interface must return decoded NTES timetable JSON. Set
`RAILDATA_NTES_LICENSE_NOTICE` to the applicable license or permission notice and
set `RAILDATA_NTES_BEARER_TOKEN` only if the approved interface uses bearer
authentication. Select one source by leaving `RAILDATA_TIMETABLE` unset in NTES mode.

Starting RailData initializes the transport without sending a request. A schedule
lookup that needs a refresh queries the selected upstream. The NTES mode uses the
same schedule API and has its own SQLite cache namespace. The synthetic NTES
tests inject an in-memory transport through the API factory.
See [reference attribution](https://github.com/ridamranjan/RailData/blob/0f83f9f/licenses/README.md).

Run the offline tests from the repository root.

```powershell
$env:PYTHONPATH = "src"
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```
