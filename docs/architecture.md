# How it works

[Documentation index](README.md)

## System overview

```text
Browser: React / TypeScript
  App: catalog, observer, timeline, inspector, forecasts
    | JSON requests, same origin
    v
FastAPI: Python
  CatalogService -> source registry -> provider adapters
          |                   |
          v                   v
     SQLite cache        bundled OMM JSON
          |
          v
  OrbitCatalog: Skyfield / SGP4 + local DE421 ephemeris
    | exact readings, sampled position buffers, tracks, forecasts
    v
Browser: Three.js
  textured Earth + GPU point cloud + selected marker and track
```

FastAPI serves `dist/` and `/api/` from one origin. Esbuild produces the frontend
bundle; there is no separate frontend dev server, React server rendering, or vector
database. The Python assistant SDK is imported only by configured chat requests.

## Startup and ingestion

1. `CatalogService` loads and validates `backend/data/sources.json`.
2. Every enabled source must have a regular bundled OMM JSON file and a timezone-aware
   acquisition date in `manifest.json`. This requirement also applies with a populated cache.
3. Manual mode (default) reads that source's bundled records. Auto mode instead
   gives the latest SQLite snapshot precedence over the bundle.
   Disabled sources are not loaded, refreshed, or used for bundle updates.
4. `OrbitCatalog.from_omm` builds Skyfield satellite objects. Overlapping NORAD IDs
   are deduplicated; the first enabled source in registry order owns an object.
5. A catalog revision hashes records and enabled source configuration. Registry order,
   labels, and colors therefore participate in invalidating frontend state.
6. In auto mode, unless offline or using `TLE_PATH`, a background thread checks refresh eligibility
   every minute. Each provider/group has a two-hour cooldown, including failed attempts.

Refreshes validate incoming records and update each successful source independently.
The manual CLI reserves provider cooldowns in the same database, validates selected
downloads, and publishes through the staged bundle writer. Selected updates leave
other source files unchanged. Manual startup ignores orbital snapshot precedence,
so a backend restart reliably loads newly committed bundles. CLI and API bundle
saves share a filesystem lock; an older running instance cannot overwrite a
manifest changed by the CLI. The CLI is a local maintainer command, not an API route.
Failure retains that source's existing records. SQLite keeps the last three snapshots
per provider/group plus attempt timestamps. Derived SQLite tables index object metadata,
all source memberships, and purpose tags. Classification evidence has a separate query
revision from the orbital revision. Browsing is paginated and virtualized; the globe
uses an independently filtered, budgeted set. See [catalog filtering](catalog-filtering.md).

`TLE_PATH` switches propagation to a local TLE catalog and disables upstream refresh
and bundle publishing. Source-registry initialization still runs, so do not remove
the default registry or required bundles when using this override.

## Coordinate and time contract

| Quantity | Convention |
| --- | --- |
| Request timestamps | Timezone required; the UI uses UTC |
| Display/date entry | User-selected IANA zone, default UTC; convert local entry to a UTC instant |
| Positions and tracks | Earth-fixed ITRS / ECEF, kilometers |
| Three.js mapping | `(x,y,z)` becomes `(x,z,-y) / 6378.137` |
| Inspector speed | GCRS inertial velocity magnitude, km/s |
| Geographic calculations | WGS84 latitude, longitude, and ellipsoidal height |
| Observer height | Meters above the WGS84 ellipsoid, not mean sea level |
| Azimuth | Degrees clockwise from north |
| Solar altitude | Apparent coordinates, no atmospheric refraction |

Keep acquisition time, element epoch, simulation time, and exact sample time distinct.
Acquisition time describes when records were obtained; element epoch describes the
orbital elements' reference instant. The `stale` flag uses a seven-day age threshold.
It is an illustrative warning, not an orbital-accuracy guarantee.

Display timezone is a browser-local context, independent of observer and propagation.
Temporal handles date-entry ambiguity and local-day boundaries; APIs and exact reading
comparisons stay UTC. See [timezones](timezones.md).

## Smooth motion and exact readings

The UI holds a shared simulation clock. Three.js reads it each animation frame;
React updates displayed time less frequently. Position buffers and exact inspector
readings are separate request streams managed by `OrbitalController`.

Adaptive sampling starts with intervals no longer than 60 seconds. Python compares
linear interpolation with direct propagation at quarter, midpoint, and three-quarter
positions. It refines intervals above 80% of the error budget, leaving a safety margin.
Targets are 0.1 km for the selected object and 1 km for background objects. The
sampler caps refinement at 1025 nodes and stops refinement at its minimum-interval
guard. Unattainable budgets become explicit per-object errors, not looser targets.
These checks constrain interpolation error relative to SGP4, not physical truth.

The frontend chooses 120-600 simulation seconds of coverage from playback speed and
measured latency. It prefetches, retains still-valid buffers during loading, and hides
expired positions rather than extrapolating. Sun directions are sampled on the same
timeline. GPU point attributes hold each object's current pair of bracketing samples;
the shader interpolates between them. Only the selected object has a dedicated marker.

Exact readings are computed directly by Python at most once per wall-clock second
during playback. They show their actual sample UTC and can lag the moving clock.
Pausing, selecting, or seeking resynchronizes them; rapid seeks coalesce for 100 ms.
Once the exact paused reading arrives, that same ECEF sample positions the selected
marker. Telemetry exports also use this exact sample, not visual interpolation.

Aborts, request serials, clock generations, observer checks, and catalog revisions
prevent late responses from restoring old state. Large catalogs use batches of at
most 1000 IDs, with at most three concurrent requests. The selected object is in the
first batch. Complete batches must agree on revision, UTC coverage, and frame before
being merged. One failed batch cancels siblings; object-level propagation errors
remain part of a successful batch response.

Bulk sampling runs in a dedicated one-worker executor, admitting at most four
outstanding jobs per process. This leaves the interactive API thread pool available
for exact readings, search and forecasts. Disconnect/task cancellation is cooperative
between sampled objects, and partial results are never cached. Exhausted admission
returns a retryable 503. Pure-Python SGP4 still shares CPU/GIL capacity with interactive
work. See [performance](performance.md) for measurements and limits.

During startup, validated per-source orbital objects are reused when assembling
the final catalog, preserving first-source ownership without a second model build.

## Forecasts

Skyfield finds rise, culmination, and set events above an elevation threshold. Passes
already underway or continuing beyond the search range are marked as clipped.
`PassVisibility` annotates their observer geometry, illumination, and sky paths.

Potential visibility requires all three conditions:

- Satellite elevation is at or above the chosen minimum.
- The satellite is illuminated by the Sun.
- Solar altitude at the observer is at or below the darkness threshold.

Transitions are searched at one-second initial spacing and refined to a 0.25-second
numerical tolerance. A pass may contain multiple viewing windows. Each window has
its own best usable moment and sampled sky path. Forecast navigation pauses the
clock at that moment; exact observer readings use the same geometry as predictions.
Calendar exports select either full geometric passes or individual viewing windows.

Missing solar ephemerides leave geometric forecasts available, with illumination
unknown. Potentially visible forecasts require the ephemeris and fail explicitly
when it is unavailable or outside date coverage. Numerical tolerances do not
establish real-world sighting accuracy.

## Module map

| Module | Responsibility |
| --- | --- |
| [main.py](../backend/main.py) | HTTP routes, lifecycle, bundle-write authorization, static frontend |
| [sources.py](../backend/sources.py) | Registry validation, cache identity, catalog revision |
| [providers.py](../backend/providers.py) | Provider adapters and OMM payload bounds |
| [catalog.py](../backend/catalog.py) | In-memory catalog, SQLite persistence, ingestion, job state |
| [catalog_index.py](../backend/catalog_index.py) | Indexed filters, stable pagination, metadata revisions |
| [classifications.py](../backend/classifications.py) | Validated type/purpose evidence and conflict merging |
| [bundle.py](../backend/bundle.py) | Deterministic JSON, checksums, staging and rollback |
| [orbits.py](../backend/orbits.py) | SGP4/Skyfield positions, tracks, pass events, metadata |
| [sampling.py](../backend/sampling.py) | Adaptive position samples |
| [visibility.py](../backend/visibility.py) | Observer conditions and viewing-window annotation |
| [App.tsx](../frontend/src/App.tsx) | Main UI and shared simulation state |
| [orbital-controller.ts](../frontend/src/orbital-controller.ts) | Request cadence and stale-response guards |
| [snapshot-batches.ts](../frontend/src/snapshot-batches.ts) | Bounded requests and coherent merging |
| [Globe.tsx](../frontend/src/Globe.tsx) | Three.js scene, GPU interpolation, picking |
| [ForecastResults.tsx](../frontend/src/ForecastResults.tsx) | Forecast results and interactive sky chart |
| [forecast.ts](../frontend/src/forecast.ts) | Forecast entries, sky projection, calendar serialization |

Brightness and weather may later be implemented as optional plugins. They must not
block the orbital engine, and unavailable estimates must remain unknown. There is
no implemented brightness/weather plugin API yet.
