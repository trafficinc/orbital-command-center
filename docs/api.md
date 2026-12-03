# Backend API

The default base URL is `http://127.0.0.1:8000`. Interactive OpenAPI documentation
is at `/docs`; the generated schema is at `/openapi.json`. The schema is authoritative
for request validation. Requests and responses use JSON except frontend assets.

## Shared conventions

- Satellite IDs are strings containing NORAD numbers, not display names.
- Timestamps require a timezone; examples use UTC `Z` notation.
- Latitude is north-positive, longitude east-positive, angles in degrees.
- Positions and tracks are ITRS ECEF kilometers; inspector speed is GCRS km/s.
- Match catalog `revision` before combining responses.
- Acquisition date, element epoch, simulation clock, and sample UTC are different.
- Numerical precision does not establish physical accuracy or sighting certainty.

## Discovery and catalog

| Route | Result |
| --- | --- |
| `GET /api/status` | Mode, count, revision, recommended time, sources, refresh and bundle-job state |
| `GET /api/sources` | Registry entries, including disabled sources |
| `GET /api/satellites` | Array of active satellite metadata |
| `GET /api/catalog` | `{revision, satellites}` with optional search/filter |
| `POST /api/catalog/search` | Indexed classified filters and revision-bound pages |
| `POST /api/catalog/display` | Independent, bounded globe display set |
| `GET /api/catalog/{id}` | Selected metadata and classification evidence |
| `POST /api/catalog/refresh` | Auto mode schedules eligible refresh; manual mode returns status without downloading |

Catalog accepts `query` (maximum 100 characters) and `group` (internal source ID).
Status reports `update_mode: "manual"` or `"auto"`. Manual is the default, uses
repository JSON, and has no scheduled refresh (`next_refresh_utc` is null). Use
the local [data updater](data-sources.md#files-and-update-commands) and restart to load
new bundles. Registry discovery includes optional disabled sources, while active
`groups` and catalog queries include only enabled ones.
GET catalog returns bounded pages: `limit` defaults to 200 (max 500), and `cursor`
continues results. POST filters and counts are described below.
Search matches names and IDs case-insensitively. Unknown groups return no matches.
`/api/satellites` returns an array, unlike the wrapped catalog response.

```sh
curl -sS http://127.0.0.1:8000/api/status
curl -sS 'http://127.0.0.1:8000/api/catalog?query=ISS&group=stations'
curl -sS -X POST http://127.0.0.1:8000/api/catalog/refresh
```

Refresh is cooldown-aware and does not wait for downloads. Poll `updating`,
`last_error`, per-group `fetched_at`, and `next_refresh_utc`. Offline/custom modes
do not download. Refresh does not rewrite repository bundles. `recommended_time`
is near an element epoch, not a statement of data freshness.

## Filtered catalog queries

`POST /api/catalog/search` accepts:

```json
{
  "sources": ["stations", "visual"],
  "object_types": ["payload"],
  "purposes": ["science", "crewed_station"],
  "inclination_min": 0,
  "inclination_max": 180,
  "max_age_days": 7,
  "as_of": "2026-10-11T05:00:00Z",
  "sort": "name",
  "direction": "asc",
  "limit": 200
}
```

Additional fields: `query`, `period_min`, `period_max`, `ids`, `cursor`, and expected
`catalog_revision`. Categories combine with AND, values with OR. Empty category lists
are unrestricted; `ids: null` is unrestricted, `ids: []` matches nothing, and ID lists
allow at most 10,000 strings. Page `limit` is 1–500. Age is absolute relative to `as_of`.

Response fields include `total`, `matching`, `offset`, `next_cursor`, `as_of`, orbital
`revision`, metadata `catalog_revision`, and classified `satellites`. Cursors freeze
age time when omitted; filter/revision changes return 409, requiring pagination restart.
Malformed cursors return 422. Page limit may change while continuing a cursor.

`POST /api/catalog/display` uses the same filters plus `budget` (100–10,000), without
page/cursor fields. It returns bounded metadata, `displayed`, and `truncated`.
API `displayed` counts selected metadata; UI Displayed counts successful samples with
valid buffers. Pinned selection is independent. Source memberships include overlaps.
Classification evidence is documented in [data sources](data-sources.md#classification-evidence).

## Exact position

`GET /api/satellites/{id}/position` requires `timestamp`. Optional `lat` and `lon`
must be supplied together. Bounds are -90..90 and -180..180 degrees.
`observer_elevation_m` defaults to 0; allowed range is -500..9000 meters.

```sh
curl -sS --get http://127.0.0.1:8000/api/satellites/25544/position \
  --data-urlencode 'timestamp=2026-10-11T05:00:00.123Z' \
  --data-urlencode 'lat=40.7128' \
  --data-urlencode 'lon=-74.0060' \
  --data-urlencode 'observer_elevation_m=0'
```

The historical instant is deliberate for the bundled example. For another catalog,
choose dates near its element epochs rather than blindly reusing this timestamp.

| Response field | Meaning |
| --- | --- |
| `measurement` | `sgp4`, a direct calculation |
| `timestamp`, `revision` | Sample instant and catalog identity |
| `ecef_km`, `frame` | Three-dimensional position and `ITRS` |
| `latitude_deg`, `longitude_deg`, `altitude_km` | WGS84 geographic state |
| `speed_km_s`, `speed_frame` | Inertial speed magnitude and `GCRS` |
| `units` | Position `km`, angle `deg`, speed `km/s` |
| `sunlit` | Boolean or null without usable solar information |
| `observer` | Null without coordinates; otherwise input location, elevation, azimuth, range and solar altitude |
| `element_epoch`, `element_age_days`, `stale` | Orbital-age metadata at the sample instant |

OMM provenance also includes `provider`, `source_id`, and `fetched_at`. Observer
solar altitude can be null while geometric observer readings remain available.

## Position buffers

`POST /api/positions` requires `timestamp`. Example body:

```json
{
  "timestamp": "2026-10-11T05:00:00.123Z",
  "satellite_ids": ["25544", "20580"],
  "adaptive": true,
  "horizon_seconds": 180,
  "selected_satellite_id": "25544"
}
```

ID lists are capped at 1000. Adaptive horizons default to 180 seconds and accept
30..600. The selected ID must be included. Omitting IDs requests the active catalog;
adaptive mode rejects catalogs larger than 1000 in one request. Chunk larger catalogs
using identical timestamps/horizons, and send the selected ID only in its own batch.

Bulk sampling has one dedicated worker per backend process and four outstanding
slots (running plus queued). Excess requests return 503 with `Retry-After: 1`.
Inspector, search, and forecast endpoints do not use this queue. Disconnects cancel
sampling cooperatively between objects; cancelled partial responses are not cached.
If a disconnected request can still receive a response, its status is 499.

Responses carry revision, frame, units, UTC coverage, selected ID, `objects`, and
`errors`. Each object has irregular `offsets_seconds`, `ecef_km`, an error budget,
probe-error metadata, and minimum/maximum sample intervals. Objects need not have
the same number of samples. Lighting uses `sun_samples`, which may be null.

Every requested ID must have an object or a per-object error. Merge only matching
revisions, UTC coverage, and frame/units. Never substitute zero coordinates for
failed objects or extrapolate outside coverage. Error budgets are interpolation
targets relative to SGP4, not real-world uncertainty estimates.

Legacy callers default to `adaptive: false`: two bracketing samples separated by
`step_seconds` (default 30, allowed 1..120). This is not the current UI buffer mode.

## Selected track

`GET /api/satellites/{id}/track` requires `timestamp`. `minutes` defaults to 120
(10..1440), and `samples` defaults to 181 (10..361). The window starts one-third
of its duration before the timestamp, not at it.

```sh
curl -sS --get http://127.0.0.1:8000/api/satellites/25544/track \
  --data-urlencode 'timestamp=2026-10-11T05:00:00Z' \
  --data-urlencode 'minutes=120' \
  --data-urlencode 'samples=181'
```

Results include sample timestamps, ECEF vectors, illumination when available, and
revision/element metadata. Solar-derived operations are limited by ephemeris coverage.
A sampled track is not a continuous precision ephemeris.

## Pass forecasts

`POST /api/passes` requires satellite ID, observer coordinates, and start time:

```json
{
  "satellite_id": "25544",
  "lat": 40.7128,
  "lon": -74.0060,
  "start": "2026-10-11T05:00:00Z",
  "hours": 24,
  "min_elevation_deg": 10,
  "visibility_mode": "potentially_visible",
  "sun_max_altitude_deg": -6,
  "observer_elevation_m": 0
}
```

| Option | Default | Allowed |
| --- | --- | --- |
| `hours` | 24 | 1..72 |
| `min_elevation_deg` | 10 | 0..90 |
| `visibility_mode` | `geometric` | `geometric`, `potentially_visible` |
| `sun_max_altitude_deg` | -6 | -18..0 |
| `observer_elevation_m` | 0 | -500..9000 |

Responses preserve geometric boundaries, peaks and clipping flags, and add best
moments, directions, sky paths, viewing windows, and rejection information.
Potentially visible mode keeps passes with usable windows. `geometric_pass_count`
still describes the underlying geometric search; `viewing_window_count` can exceed
the number of returned passes. Brightness/weather evaluation flags are false.
Forecast staleness covers the greatest element age across the search window.

## Bundle job and optional chat

`POST /api/catalog/bundle` requires `ORBIT_ALLOW_BUNDLE_UPDATE=1`, no custom TLE
override, a loopback client/local host, acceptable origin/fetch-site headers, and
`X-Bundle-Token` from this process's status response. Prefer the local UI.

HTTP 202 means accepted, not completed. Poll `bundle.updating` and
`bundle.last_error`. Do not log, commit, or forward the per-process token to
untrusted clients. See [bundle publication](data-sources.md#publish-a-new-bundle).

`POST /api/chat` accepts `message` (1..4000 characters) and optional
`observer: {lat, lon}`. It requires the optional SDK and backend credentials/model.
It returns `{text, tool_results}` using exact-position and geometric-pass tools.
It is not streamed, has no frontend panel, and does not calculate conjunction risk
or resolve arbitrary place names.

## Errors

| Status / location | Meaning |
| --- | --- |
| 422 | Invalid arguments, unknown exact-query object, or rejected orbital operation |
| 403 | Bundle writing disabled or local authorization failed |
| 409 | Filter/revision changed during pagination, or another bundle job already admitted |
| 503 | Sampling capacity exhausted/stopping (Retry-After: 1), or optional chat unavailable |
| 499 | Client disconnected during position sampling |
| 502 | Assistant provider failure or tool-loop budget exceeded |
| HTTP 200 buffer `errors` | Per-object propagation/sampling failure |
| Status `last_error` | Upstream failure with retained catalog data |
| Status `bundle.last_error` | Accepted bundle job failed later |

Request-validation `detail` can be an array; application errors normally use a string.
