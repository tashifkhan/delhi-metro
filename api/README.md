# Delhi NCR Metro FastAPI Wrapper

Typed, modular FastAPI wrapper over DMRC and NCRTC passenger APIs and NMRC public pages.

## Stack

- FastAPI
- Pydantic v2
- httpx (async)
- uv (dependency + runtime)

## Structure

```
main.py        FastAPI app, router registration, error mapping
routes/
  docs.py      custom docs landing + playground (Stat APIs style)
  health.py    liveness probe
  planner.py   v2 journey planner, spans both networks
  dmrc/        lines, stations, journeys, notifications, maps
  nmrc/        lines, stations, notifications, maps
  ncrtc/       lines, stations, notices, maps, live trains and parking
services/
  planner.py   v2 source selection with fallback, spans both networks
  dmrc/        line, station, journey, notification, map_asset, sarthi
  nmrc/        catalog, station, journey, notification, map_asset, plus
               parsing (HTML) and data (checked-in reference tables)
clients/       upstream HTTP clients: dmrc (passenger API), frontend (static
               assets), sarthi (journey API), nmrc (public website)
schemas/       pydantic models shared by both networks: common, line, station,
               journey, notification, map_asset, sarthi, planner
core/          config, errors, validation helpers, station crosswalk, age limits
               (freshness), CDN policies (cdn) and the upstream cache
scripts/       standalone research/probe and catalog-generation scripts
data/          generated legacy/Sarthi station ID and slug crosswalk
tests/         unittest suite, runnable with `python -m unittest discover -s tests`
```

`routes/` and `services/` are split by **network** first, then by domain.
`routes/dmrc/__init__.py` and `routes/nmrc/__init__.py` each list their domain
routers, and `main.py` mounts the list under the network prefix. They aren't
nested in a parent router because FastAPI rebuilds every route at each level,
which slows a cold start. Anything spanning both networks
(the v2 planner) stays at the top level, as do `schemas/` and `clients/` —
schemas are the shared contract that makes the two networks interchangeable.

Routes own their URL prefix and OpenAPI tag; services hold the domain logic as
plain async functions and call the shared client instances.

## Run locally

```bash
uv sync
uv run uvicorn main:app --reload
```

Open docs:

- Landing page: `http://127.0.0.1:8000/`
- Live playground: `http://127.0.0.1:8000/playground`
- Swagger UI: `http://127.0.0.1:8000/docs`
- ReDoc: `http://127.0.0.1:8000/redoc`
- OpenAPI JSON: `http://127.0.0.1:8000/openapi.json`

## API versions

- `/api/v1` — legacy DMRC website API wrapper, one endpoint per upstream resource
- `/api/v2` — journey planning served by Delhi Metro Sarthi, with `/api/v1`'s
  DMRC planner as the fallback

### v2 planner

```
GET /api/v2/journeys/plan
  ?from_station_code=AIIMS
  &to_station_code=ASDM
  &strategy=least-distance|minimum-interchange
  &journey_time=<ISO-8601, optional>
  &exclude_airport_line=false
  &source=sarthi|dmrc            # optional, pins the upstream
```

One normalized `PlannedJourney` is returned regardless of which upstream
answered:

- `source` reports the upstream that served the plan.
- `fallback_reason` is set when Sarthi failed and DMRC served the request.
- Sarthi-only fields (`platform_name`, `direction`, `towards_station`,
  `distance_km`, `line_color`, per-journey `total_distance_km`) are `null` on a
  fallback plan.
- `exclude_airport_line` reports whether exclusion was actually applied; the
  DMRC planner has no such switch, so a fallback plan reports `false`.
- Station codes may be given in either upstream's vocabulary; they are
  translated through the crosswalk in `data/stations.normalized.json`.

Failure behavior: Sarthi reports bad input and internal faults alike as a
generic HTTP 500, so it is never retried. Any Sarthi failure — timeout,
transport error, 500, schema drift, or a station missing from its catalog —
degrades to DMRC. Only a subsequent DMRC failure surfaces as an error.

### v1 endpoints

- `GET /api/v1/health`
- `GET /api/v1/dmrc/lines`
- `GET /api/v1/dmrc/notifications`
- `GET /api/v1/dmrc/notifications/{page_slug}`
- `GET /api/v1/dmrc/stations/search`
- `GET /api/v1/dmrc/lines/{line_code}/stations`
- `GET /api/v1/dmrc/stations/{station_code}`
- `GET /api/v1/dmrc/journeys/fare-route`
- `GET /api/v1/dmrc/journeys/fare-route/least-distance`
- `GET /api/v1/dmrc/journeys/fare-route/minimum-interchange`
- `GET /api/v1/dmrc/journeys/first-last-train`
- `GET /api/v1/dmrc/journeys/first-last-train/least-distance`
- `GET /api/v1/dmrc/journeys/first-last-train/minimum-interchange`
- `GET /api/v1/dmrc/journeys/complete`
- `GET /api/v1/dmrc/maps/assets`
- `GET /api/v1/dmrc/maps/{family}`
- `GET /api/v1/dmrc/maps/{family}/assets?format=image|pdf|any`
- `GET /api/v1/dmrc/maps/{family}/download?format=image|pdf|any`
- `GET /api/v1/dmrc/maps/{family}/file?format=image|pdf|any`
- `GET /api/v1/dmrc/maps/assets/{asset_id}`
NMRC (Noida Metro) mirrors the DMRC paths and schemas one-for-one:

- `GET /api/v1/nmrc/lines`
- `GET /api/v1/nmrc/lines/{line_code}/stations`
- `GET /api/v1/nmrc/stations/search`
- `GET /api/v1/nmrc/stations/{station_code}`
- `GET /api/v1/nmrc/notifications`
- `GET /api/v1/nmrc/maps/assets`
- `GET /api/v1/nmrc/maps/assets/{asset_id}`
- `GET /api/v1/nmrc/maps/{family}`
- `GET /api/v1/nmrc/maps/{family}/assets?format=image|pdf|any`
- `GET /api/v1/nmrc/maps/{family}/download?format=image|pdf|any`
- `GET /api/v1/nmrc/maps/{family}/file?format=image|pdf|any`

`GET /api/v2/journeys/plan` resolves the network from the station codes, so an
Aqua Line journey needs no extra parameter. When the endpoints sit on
different networks the planner stitches both halves together through the
Sector 52/51 foot-overbridge (`services/interchange.py`), returning
`source: "combined"`, a `transfer` leg for the walk, and fares summed with a
per-network `breakdown` since the two operators ticket separately.

NMRC publishes no API, so `services/nmrc/` scrapes the operator's public pages:
station names come from the journey planner's select, journeys from its
encrypt-then-render form, notices from the press-release pages, and the map
from a static image. Parsing lives in `services/nmrc/parsing.py` as pure
functions over HTML; when a page cannot be read, the service falls back to the
checked-in tables in `services/nmrc/data.py` and reports that in the journey's
`fallback_reason`.

## Configuration

Environment variables (optional):

- `DMRC_DEBUG` (default: `false`)
- `DMRC_DMRC_BASE_URL` (default: `https://backend.delhimetrorail.com/api/v2/en/`)
- `DMRC_DMRC_TIMEOUT_SECONDS` (default: `20.0`)
- `DMRC_DMRC_FRONTEND_BASE_URL` (default: `https://delhimetrorail.com/`)
- `DMRC_DMRC_FRONTEND_TIMEOUT_SECONDS` (default: `20.0`)
- `DMRC_MAP_DOWNLOAD_MAX_BYTES` (default: `26214400`, or 25 MiB)
- `DMRC_NMRC_BASE_URL` (default: `https://www.nmrcnoida.com/`)
- `DMRC_NMRC_TIMEOUT_SECONDS` (default: `20.0`)
- `DMRC_SARTHI_BASE_URL` (default: `https://dmrc.autope.in/metro/v4/`)
- `DMRC_SARTHI_TIMEOUT_SECONDS` (default: `8.0`, deliberately short so a slow
  upstream falls back quickly)
- `DMRC_SARTHI_ENABLED` (default: `true`; set `false` to serve `/api/v2` from
  DMRC only)
- `DMRC_STATION_CATALOG_PATH` (default: `data/stations.normalized.json`)
- `GEMINI_API_KEY` (no default). Lets `/maps/layout` read a changed official
  map. Without it the API serves the last saved layout and says why.
- `GEMINI_MODEL` (default: `gemini-4-hydrogen`)
- `GEMINI_THINKING_LEVEL` (default: `high`; empty uses the model's default)
- `MAP_LAYOUT_NMRC_ENABLED` (default: `true`)
- `MAP_LAYOUT_DMRC_ENABLED` (default: `false`; Delhi coordinates come from
  DMRC's own data, so reading its map is opt-in)
- `DMRC_MAP_LAYOUT_RECHECK_SECONDS` (default: `21600`, how long one process
  trusts the last image hash before fetching the image again)
- `DMRC_MAP_LAYOUT_MIN_COVERAGE` (default: `0.6`, the share of stations a new
  read must find before it replaces the old layout)
- `DMRC_MAP_LAYOUT_TILE_PX` (default: `2048`, the largest tile sent to Gemini)

## Caching

A stale fare, live status, parking count or alert is worse than an error. Each of
those has one age limit in `core/freshness.py`, counted from when the operator was
asked. The process and Vercel's CDN share it, and neither serves it any later. The
app then keeps its own copy for 2 to 5 minutes on top.

| Data | Oldest the API or CDN serves | If the operator is down |
| --- | --- | --- |
| DMRC line, station and lift status, and v1 routes and fares | 2 minutes | error |
| NCRTC lifts and gates | 2 minutes | the station page stays, with their status unknown |
| NCRTC trains and parking counts | 1 minute | error |
| Notices | 5 minutes | the feeds that still work, or an error |
| v2 plan | 1 minute, with Noida and NCRTC fares up to 5 | a fallback plan if there is one, or an error |
| Station search and names | about a day, 2 for NCRTC | the last copy |

- **Process.** `core/upstream_cache.py` makes one upstream request per key at a
  time. After a failure it waits 30 seconds by default before asking again, so
  requests during an outage fail fast.
- **CDN.** A route declares a policy from `core/cdn.py`. Caches report the age of
  what they return, and `CdnMiddleware` gives Vercel only the time that is left.
  Errors, and answers with a missing, stale or fallback part, get `no-store`. A v2
  plan for "now" also ends when the smart-card price or the day changes.

An answer served by the CDN doesn't reach the function, so request analytics don't
count it.

## Station ID crosswalk

The two upstreams use different IDs and occasionally different station codes.
Refresh the checked-in normalized JSON and CSV catalogs with:

```bash
uv run python scripts/normalize_station_catalogs.py \
  --json-output data/stations.normalized.json \
  --csv-output data/stations.normalized.csv
```

See `../docs/station-identifiers.md` for the schema, lookup indexes, matching
rules, and the current unmatched-station report.

## Notes

- `family` values: `network`, `airport-express`, `rapid-metro`.
- NMRC currently publishes one Aqua Line network, so its only populated map
  family is `network`.
- NMRC's malformed `Access-Control-Allow-Origin :` response header is rejected
  by strict HTTP parsers. Its client uses a tolerant standard-library transport
  in a worker thread so FastAPI's event loop remains non-blocking.
- If DMRC does not currently publish a PDF for a family (for example, airport-express
  or rapid-metro in the observed build), PDF fields return `null` or file endpoints
  return `404`.

## NCRTC, card fares, and offline data

NCRTC data lives under `/api/v1/ncrtc`. Its two line codes are `RRTS` for
Namo Bharat and `MRTS` for Meerut Metro. Both use the operator station codes
such as `Z00`, `A04`, and `AS2`. Use `/stations`, `/stations/search`,
`/stations/{code}`, and `/lines/{code}/stations` for station data. The
Namo Bharat line catalog lists every station on the corridor. Journey plans
apply the provisional express stops and Duhai Depot spur separately.

The live endpoints are `/stations/{code}/next-trains`, `/trains/live`, and
`/parking`. They return `{data, stale, fetched_at}`. Availability refreshes
at most once a minute per resource and process. If a refresh fails they return
an error, so `stale` is always false there. Static feeds, such as the station
list and `/help`, keep the last good payload and mark it `stale` with its
original timestamp. A station page does the same if its details feed fails, with
lift and gate status set to null. Static catalog responses keep
their shared schemas and include freshness on the NCRTC records. The static
`/help` feed provides contacts, FAQs, and found items. Station
lists also expose `X-NCRTC-Stale` and `X-NCRTC-Fetched-At` for empty results.

`/api/v2/journeys/plan` accepts station codes from DMRC, Sarthi, NMRC, and
NCRTC. It tries the available walking links for a combined trip and keeps
the fastest result. A combined fare has an operator breakdown. NCRTC fares
list the available `fare.classes`, with Standard matching `fare.normal`.
`fare.smart_card` is a derived estimate where the operator publishes a card
rule. It uses the departure time in Asia/Kolkata and is null for NCRTC.

Notification detail endpoints for all three operators expose `body_blocks`
alongside the existing `content` HTML. The offline snapshot and its download
contract are documented in [Offline metro export](../docs/offline-export.md).
