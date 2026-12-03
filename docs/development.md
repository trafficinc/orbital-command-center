# Development

## Setup and code map

Use [Quick start](../README.md#quick-start). Run commands from the repository root.
`npm run dev` builds once and watches Python; rebuild frontend edits and restart
for environment/registry changes. Generated `dist/`, `artifacts/`, caches, and
virtual environments are ignored.

```text
React / TypeScript -> same-origin FastAPI -> CatalogService -> OrbitCatalog
                            |                    |                |
                          dist/           OMM bundles/SQLite   Skyfield/SGP4 + DE421
Three.js <- adaptive buffers, exact readings, tracks, forecasts <-+
```

| Files | Responsibility |
| --- | --- |
| `backend/main.py`, `models.py` | Routes, lifecycle, validation, static files, local authorization |
| `backend/catalog.py`, `catalog_index.py` | Ingestion, persistence, indexed filters, revisions, pagination |
| `backend/sources.py`, `providers.py` | Registry, provider adapters, cache identity |
| `backend/data_update.py`, `bundle.py`, `updates.py` | CLI, staged publication, cooldown/locks |
| `backend/orbits.py`, `sampling.py`, `visibility.py` | Propagation, adaptive samples, observer geometry, forecasts |
| `backend/classifications.py` | Evidence validation and conflict merging |
| `backend/agent.py` | Optional tool-calling assistant |
| `frontend/src/App.tsx`, `useOrbitalData.ts` | Shared clock, observer, UI state |
| `frontend/src/orbital-controller.ts`, `snapshot-batches.ts` | Request cadence, stale-response guards, batching |
| `frontend/src/Globe.tsx`, `earth-textures.ts`, `globe-visuals.ts`, `night-ground.ts` | Scene, interpolation, texture lifecycle, display geometry |
| `frontend/src/useCatalog.ts`, `catalog-filters.ts` | Catalog queries, filters, revisions |
| `frontend/src/forecast.ts`, `ForecastResults.tsx` | Forecast display, sky chart, calendar export |
| `frontend/src/timezone.ts`, `TimezoneContext.tsx`, `LocalDateTimeInput.tsx` | Temporal conversion, preferences, DST resolution |
| `backend/tests/`, `scripts/` | Backend tests, frontend/browser checks, builds, benchmarks |

## Calculation and rendering contracts

Python owns orbital calculations. Extend request models, response types, and tests
together; preserve UTC, units, frames, element epochs/age, sources, and revisions.

| Quantity | Convention |
| --- | --- |
| API time | Timezone required; UI requests/exports use UTC |
| Acquisition / epoch / simulation / sample time | Separate fields and meanings |
| Position / track | Earth-fixed ITRS ECEF, km |
| Three.js mapping | `(x,y,z)` → `(x,z,-y) / 6378.137` |
| Inspector speed | GCRS inertial magnitude, km/s |
| Geography / observer height | WGS84, ellipsoidal meters |
| Azimuth / solar altitude | Clockwise from north / apparent altitude without refraction, degrees |
| Stale indicator | Seven-day element-age threshold; no accuracy guarantee |

Adaptive sampling compares linear interpolation with SGP4 at quarter/mid/three-quarter
points. Initial intervals are at most 60 seconds; refinement starts at 80% of the
budget, targets 0.1 km selected / 1 km background, and caps nodes at 1025 with a
minimum-interval guard. Unattainable budgets produce per-object errors. These constrain
interpolation error relative to SGP4, not real-world orbital uncertainty.

The UI requests 120–600 simulation seconds based on speed/latency. GPU interpolation
uses bracketing samples; valid prior buffers remain during prefetch, expired positions
are hidden, and extrapolation is forbidden. Sun direction shares the timeline.
Exact inspector readings/exports use direct SGP4 at most once per wall-clock second;
pause/select/seek resynchronize, rapid seeks coalesce for 100 ms, and the paused
selected marker uses the exact reading. Request cancellation, generations, observer
checks, and revisions reject obsolete responses.

The client batches at most 1000 IDs with three concurrent requests, selected object
first. Merge only complete matching revision/coverage/frame responses; failed batches
cancel siblings. Bulk sampling has one worker and four outstanding slots per process;
overload returns retryable 503. Cancellation is cooperative between objects, and
partial results are never cached. The separate worker leaves interactive API capacity
available but still shares CPU/GIL. Parsed validated models are reused at startup.
Position cache is bounded to 16 entries and 32 MiB estimated serialized payload,
cleared on rebuild; this is not a total process-memory limit. Times are not rounded.

Skyfield finds geometric pass events, retaining multiple culminations and clipped
boundaries. Illumination/darkness transitions start at one-second spacing and refine
to 0.25-second numerical tolerance. Each viewing interval has its own best moment
and sky path. Missing/out-of-range DE421 leaves geometry available and viewing
predictions explicitly unavailable. See [user guide](user-guide.md#forecasts-and-exports)
for interpretation and [API](api.md) for limits.

Tracking/startup must work without optional AI SDKs or credentials. Brightness/weather
plugins are not implemented. Future plugins must identify inputs, units, timestamps,
sources, and availability; missing/failing estimates stay unknown and never block
tracking or geometric/illumination forecasts. Follow [AGENTS.md](../AGENTS.md).

## Verification

```sh
npm run check:release
```

This runs TypeScript, production build, all non-browser frontend suites, backend
pytest, Python dependency consistency, and a fresh-cache offline smoke with external
sockets blocked and AI credentials removed. It verifies shipped files stay unchanged.
`PYTHON_BIN` selects an isolated interpreter. For targeted work:

```sh
npm run typecheck
npm run build
.venv/bin/python -m pytest backend/tests -q
npm run test:orbital
npm run test:forecast
```

Other suites are listed in [package.json](../package.json). Use the relevant tests;
keep synthetic data and mocked downloads in temporary directories, away from shipped
bundles. Preserve historical fixtures separately. A skipped optional SDK test does
not verify a live provider.

Start the app in another terminal, then run:

```sh
npx playwright install chromium
npm run test:browser
npm run test:browser:earth
npm run test:browser:drag
npm run test:browser:maps
npm run test:browser:map-labels
npm run test:browser:visual-polish
npm run test:browser:recovery
npm run test:browser:catalog
```

`APP_URL` selects the server and `PLAYWRIGHT_CHROMIUM_EXECUTABLE` selects Chromium.
Suites write ignored screenshots/reports to `artifacts/`. Review console errors and
screenshots for desktop/mobile layout, close-up textures, night controls, search,
picking, pause/seek, forecasts, timezone/DST entry, exports, and recovery behavior.
QA mocks prevent production bundle writes and inject recovery/solar test fixtures.
Launch failure is an unverified browser check. Static rendering and shader-reference
tests do not establish React boundary capture or GPU correctness.

### Benchmarks

Run without competing tests/processes:

```sh
CATALOG_BENCH_OBJECTS=100000 npm run benchmark:catalog
npm run benchmark:orbital -- --output artifacts/orbital-benchmark-180.json
npm run benchmark:orbital -- --horizon 600 --output artifacts/orbital-benchmark-600.json
npm run benchmark:orbital -- --counts 1000 2000
CATALOG_BENCH_SECONDS=15 npm run test:browser:catalog
```

| Benchmark | Measures / limits |
| --- | --- |
| Catalog | Temporary synthetic metadata indexes, filtered 200-row queries, response size; excludes propagation/rendering |
| Orbital | Real local bundles, temporary cache, TestClient: construction, filters, buffers, concurrent exact readings/forecasts; excludes imports/process launch/network |
| Browser catalog | 1000/2000/5000/10000 budgets, desktop 1440×960/mobile 390×844, DPR 1, Balanced, 3 s warmup/6 s default sampling, renderer/FPS/frame intervals/counts/resources |

Record machine/CPU/GPU, renderer, resolution, budget, and SGP4 acceleration; repeat
runs before claims. API exact samples are taken 100 ms after each completed request,
up to 300, so small-run p95 is diagnostic. Peak RSS includes TestClient/responses;
GPU resource counts and exposed JS heap are not total GPU/process memory.
`ORBIT_BROWSER_SOFTWARE=1` selects software-rendered functional checks; those timings
do not establish hardware FPS. At 60x, a 600-second buffer covers ten real seconds.

Keep the 2,000 default until measured browser sign-off. Proposed reference-machine
targets: startup <2 s, filtered page <100 ms, 2,000-object/180 s buffer <2 s and exact
p95 <500 ms; 10,000-object buffer <8 s; desktop ≥50 FPS and mobile ≥30 FPS at its
chosen budget. These are targets, not verified portable guarantees or CI assertions.

## Offline map preparation

The checked-in pack runs without preparation dependencies or network access. To
rebuild it, install the optional image tool and explicitly allow source downloads:

```sh
.venv/bin/pip install -r backend/requirements-maps.txt
.venv/bin/python scripts/prepare-maps.py --terrain --download
npm run test:maps
npm run build
```

Sources are cached in ignored `artifacts/map-sources/`; omit `--download` for a fully
local rebuild. `--source-dir PATH` changes that preparation cache. `--regions europe`
limits regional coverage; global tiles are always included. Output lives in
`frontend/public/assets/maps/`, including manifest/provenance and separate elevation
grids; commit it with the resized global fallbacks and preserve attribution. Keep
Pillow out of core runtime requirements. Preparation needs enough RAM to decode the
large source rasters. [offline-maps.ts](../frontend/src/offline-maps.ts) validates local
paths, chooses visible tiles, bounds loads/GPU residency, and disposes obsolete images.
Runtime map requests must stay on the application origin. Browser map checks block
all external requests and exercise each region, missing files, and mobile controls.

## Release checklist

- Run automated and browser checks above; record failures/skips and actual measurements.
- Review `git diff --check`, staged paths, asset attribution, and changed behavior docs.
- Confirm a code license; imagery licenses do not license application code.
- Obtain visual/performance sign-off before claiming verified rendering performance.
- Review version/date, branch, remote, and tag before committing/publishing a release.

No published release or browser/performance sign-off is established by this guide.
Historical verification runs remain available in Git history.
