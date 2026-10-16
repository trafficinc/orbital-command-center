# Development guide

[Documentation index](README.md)

## Layout and workflow

```text
backend/        API, ingestion, propagation, sampling, visibility, optional agent
backend/data/   source registry, committed OMM bundles, manifest, TLE fixture, DE421
backend/tests/  orbital, source, cache, visibility, bundle, and optional-agent tests
frontend/src/   React UI, Three.js scene, request control, forecasts and exports
frontend/public/ HTML and local visual assets
scripts/        build, dev server, frontend tests, browser QA
docs/           project guides
dist/           generated frontend build, ignored
artifacts/      generated test bundles and screenshots, ignored
```

Use [Quick start](../README.md#quick-start). Core Python's recorded dependency set
is in `backend/requirements.lock.txt`; broader ranges in `requirements.txt` support
intentional upgrades. Node dependencies are declared in `package.json` and locked
with integrity hashes in `package-lock.json`; install with `npm ci`. The Temporal
polyfill is pinned, with a JSBI transitive override for the verified version.
`npm run dev` builds once and watches Python files. Rebuild frontend edits; restart
for registry/environment changes. Do not commit generated builds or caches.

Python owns orbital math. Extend request models, response types, and tests together.
Preserve timestamp, units, frame, epoch, revision, source, and age semantics. Do not
replace exact inspector data with visual interpolation. The [architecture guide](architecture.md)
maps modules and calculation contracts.

## Verification

Run from the repository root:

`npm run check:release` runs the full non-browser sequence below, a Python
dependency consistency check, and `smoke:offline`. `PYTHON_BIN` can select an
isolated interpreter. It does not replace the browser or publication checklist
in [release readiness](release-readiness.md).

```sh
npm run typecheck
npm run build
npm run test:forecast
npm run test:orbital
npm run test:bundle
npm run test:sources
npm run test:catalog
npm run test:timezone
npm run test:startup
npm run test:earth
npm run test:visuals
npm run test:recovery
npm run test:night-ground
.venv/bin/python -m pytest backend/tests -q
```

| Suite | Focus |
| --- | --- |
| Backend orbits/sampling | Reference propagation, boundaries, adaptive budgets, exact readings |
| Backend visibility | Illumination transitions, clipping, observer geometry |
| Backend catalog/sources | Persistence, cooldown, configuration, overlaps, adapters, large requests |
| Backend bundle | Authorization, failure retention, staging/rollback, offline releases |
| Backend data updater | Source selection, disabled/list/validation behavior, bootstrap, partial writes, failed retries, shared cooldown/locks, manual cache precedence |
| Backend performance | Parsed-model reuse, overlapping-record validation, bounded worker admission, disconnect/task cancellation, cache safety and independent interactive requests |
| Backend agent | Optional dispatch without relying on a live provider |
| `test:forecast` | API-backed rendering, sky projection, calendar output |
| `test:orbital` | Clock matching, cadence, delayed responses, seek/pause, revisions |
| `test:bundle` | Enabled/disabled, pending, saved, and error UI states |
| `test:sources` | Large batching, concurrency, cancellation, revision/coverage integrity |
| `test:catalog` | Classification controls, fixed-row virtualization, filtered requests and pagination |
| `test:timezone` | Presentation, UTC invariants, DST gaps/folds, civil-day lengths, persistence fallback |
| `test:startup` | Full initial app render before status/catalog availability |
| `test:earth` | Texture tiers, filtering, single-flight loading, GPU limits, failure and disposal |
| `test:visuals` | Marker bounds, occlusion, coverage tangency, past/future split, arrow direction, buffer reuse, geographic assets |
| `test:recovery` | Healthy/failure states, safe diagnostics, targeted reset, storage denial, root placement |
| `test:night-ground` | Ground tonal parameters, defaults/clamping, city-light/twilight invariants, slider rendering and preference wiring |

Use `CATALOG_BENCH_OBJECTS=100000 npm run benchmark:catalog` for temporary synthetic
metadata/index measurements, not browser FPS or SGP4 benchmarks. Backend
`test_catalog_filters` covers memberships, classification conflicts/persistence,
Unknown handling, numeric filters, pagination, independent budgets and buffer caching.

Use `npm run benchmark:orbital` for real-bundle API timing, or
`npm run test:browser:catalog` against a running app for desktop/mobile budget and
workflow checks. See [performance](performance.md) for reports, targets and caveats.

Frontend helpers/components are bundled into ignored `artifacts/`. Scientific-library
deprecation warnings are distinct from failed tests. A skipped optional SDK test is
not live-provider verification. Test counts change; do not make them release promises.

## Browser QA

Run the app first, then:

```sh
npx playwright install chromium
npm run test:browser
npm run test:browser:recovery
```

The script prefers installed macOS Chrome. Use `APP_URL` for another port or
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` for another browser binary. It checks desktop/mobile
layout, asset-loaded flags, canvas pixels/motion, camera controls, search, forecasts,
exports, paused exact-marker agreement, and settings. Maintainer endpoint mocks keep
QA from rewriting production files; status mocks exercise source labels/colors.

The recovery browser suite serves a fault-injection fixture through Playwright
routes, not production endpoints or debug controls. It checks real React error
capture, desktop/mobile layout, keyboard focus, reload/reset actions, preserved
watchlist/location, and denied storage. The non-browser recovery suite checks
state/lifecycle helpers and static fallback rendering; server-side rendering
alone does not exercise React error-boundary capture.

Review screenshots and console errors. Subprocess restrictions can block the suite;
report that gap instead of inferring visual correctness from typechecks. This is not
a 10,000-object performance benchmark. Record device, resolution and object count
when making FPS claims.

## Data and extension work

Use [data-source maintenance](data-sources.md). Mock downloads in tests and use
temporary directories for synthetic catalogs; do not overwrite committed bundles.
Keep historical reference fixtures separate from current starter data.

The assistant uses the same orbital functions as direct controls. Core imports,
startup, UI and predictions must not require its SDK or credentials. Streamed chat,
conversation history, frontend chat, arbitrary-city geocoding and conjunction risk
are not implemented.

Brightness/weather may later be added as optional plugins under [AGENTS.md](../AGENTS.md).
Results must identify units, timestamps, sources and availability. No plugin loader
is implemented yet. Missing/failing estimates remain unknown and must not block
geometric or illumination forecasts.

## Contribution checklist

- Scope changes to the workflow and its owning modules.
- Test backend/frontend contract changes and update schema/examples.
- Preserve cold offline startup and AI independence.
- Test seek, pause/resume, observer changes, revisions and late responses for clock work.
- Test disabled sources, empty-cache startup and failure retention for ingestion work.
- Update docs when behavior changes; retain asset attribution.
- Do not commit credentials, caches, `dist/`, or test artifacts.
- Report actual verification and remaining limitations.
