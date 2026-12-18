# RailData architecture

[Home](../README.md) / Architecture

RailData runs one Node.js HTTP server. It serves the browser interface and the versioned API on the same loopback origin. Paths below are relative to [RailData](../RailData/).

## Follow a request

```mermaid
flowchart TD
    Client[Browser or HTTP client] --> HTTP[server/request.js]
    HTTP --> Router[server/routes.js]
    Router --> Assets[server/assets.js]
    Assets --> UI[frontend and src/docs]
    Router --> Lookup[server/lookup.js]
    Router --> Handlers[api/v1 handlers]
    Lookup --> Handlers
    Handlers --> Local[(SQLite)]
    Handlers --> Providers[Provider adapters]
    Sync[Sync jobs] --> Providers
    Sync --> Local
```

1. [server.js](../RailData/src/server.js) constructs the request handlers and shared resources. Its exported factory also lets tests supply an in-memory database.
2. [request.js](../RailData/src/server/request.js) parses the path and query, supplies a cancellation signal, sets usage headers when billed and converts failures into JSON errors. Routes opt into logging with a sanitized path.
3. [registry.js](../RailData/src/server/registry.js) describes endpoint names, methods, route groups, examples and Playground modes. [routes.js](../RailData/src/server/routes.js) dispatches requests. [lookup.js](../RailData/src/server/lookup.js) handles the lookup family, including provider and database variants.
4. [Endpoint modules](../RailData/src/api/v1/) validate inputs and perform the selected lookup. Shared [provider adapters](../RailData/src/common/provider/), [validation](../RailData/src/common/validation/) and [reservation helpers](../RailData/src/common/reservations/) support multiple handlers.
5. The handler returns data through the request context. [response.js](../RailData/src/common/response.js) defines shared response helpers. [Monitoring](../RailData/src/monitoring/) handles logs and health checks.

### Optional normalized responses

For [normalized responses](NORMALIZATION.md), the request handler passes successful v1 results to [normalized-view.js](../RailData/src/common/normalized-view.js). The [adapters](../RailData/src/common/normalization/adapters.js) translate provider-specific shapes before the shared projection builds station and train indexes. Coordinate review decisions are reused only within one response. The next request reads a fresh snapshot.

## Where the data comes from

The [database guide](DATABASE.md) maps the SQLite files, tables, keys and API dependencies. It includes a Mermaid ERD, measured query timings, integrity findings and rollback guidance.

The URL determines whether a lookup may contact a provider. For example, `train-information/database/NTES/12345` reads a saved schedule. The corresponding `request` route can fetch a fresh one. The [train modules](../RailData/src/common/trains/) keep provider observations, combine compatible schedules and maintain the saved Consensus index. The live and saved tie-break rules differ. See [API behavior](API.md) and [refresh behavior](OPERATIONS.md).

SQLite files live under `database/`. Fresh checkouts can lack directory data, saved journeys and station snapshots. A failed refresh and an empty result have different meanings. Check the endpoint's contract before changing fallback behavior. PNR requests use POST bodies and bypass schedule storage and request logging.

## Browser and documentation

[assets.js](../RailData/src/server/assets.js) maps explicit URLs to files, injects [shared navigation](../RailData/frontend/shared/), and renders the Playground catalog and documentation. The catalog and examples are prepared from application metadata. Templates and navigation are read on each request. [API pages](../RailData/src/docs/index.js) share a sidebar with one current link. Both `/docs` and `/api-docs` serve these pages.

[Playground](../RailData/frontend/playground/) owns request controls, comparison, response previews and map cleanup. Leaflet loads when the map preview needs it. [Health](../RailData/frontend/health/) shows checks and sync progress. [Logs](../RailData/frontend/logs/) groups usage by day in India. [Shared time utilities](../RailData/src/common/time.js) are also served as `/time.js`.

### Rail Atlas and themes

[Rail Atlas](../RailData/frontend/rail-atlas/) fetches the nationwide snapshot and listens on `/rail-atlas/events` for revision changes. It groups trains by type for each snapshot and searches journey and station fields in the browser. The [track worker](../RailData/frontend/rail-atlas/tracks-worker.js) reads the bundled compressed network for route playback. The [theme studio](../RailData/frontend/shared/theme.js) stores appearance settings in browser storage. The atlas redraws when the tone or palette changes.

## Background work

[Lifecycle](../RailData/src/server/lifecycle.js) starts the CLI server, schedules maintenance and closes timers. [Refresh management](../RailData/src/refresh.js) coordinates due work and recovery. [Sync entry points](../RailData/src/sync/) expose jobs through npm. Tests can create a server without launching CLI maintenance. See the [operations guide](OPERATIONS.md) before starting a bulk job.
