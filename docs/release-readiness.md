# Release Readiness

Status: local release candidate, not a published or visually signed-off release.
This is the stopping point for current feature work. See [CHANGELOG.md](../CHANGELOG.md).

## Large-Catalog Follow-Up

On 2026-10-15, the enabled eight-source catalog contains 12,130 unique objects,
including 11,125 Starlink and 651 OneWeb records. Startup now reuses validated
orbital models; bulk sampling has a dedicated bounded worker with cancellation.
The sidebar distinguishes loaded/matching/successfully sampled display counts and
exposes the globe limit. The default remains 2,000.

`npm run check:release` passed: 118 backend tests passed, one optional SDK test was
skipped, all frontend checks and production build passed, dependency checks passed,
and the fresh-cache offline smoke passed with all 12,130 objects and eight sources.

Real-bundle API measurements on macOS 15.8.1 ARM64, Python 3.13.5, with the
pure-Python SGP4 fallback (one run per budget, in-process TestClient, no browser or
network timings). CPU model/RAM identification was restricted by the sandbox.
Service construction was 0.53 seconds for the 180-second run and 0.42 seconds for
the 600-second run; Python imports/process launch are excluded. Source-filter page
queries took 3-5 ms. Sampling retained the original interpolation error budgets.

| Objects | 180 s buffer | Exact reading p95 during sampling | 600 s buffer | Exact reading p95 during sampling |
| --- | --- | --- | --- | --- |
| 1,000 | 0.39 s | 225 ms (3 samples) | 1.06 s | 138 ms (7 samples) |
| 2,000 | 0.95 s | 101 ms (4 samples) | 2.42 s | 93 ms (15 samples) |
| 5,000 | 2.71 s | 434 ms (7 samples) | 6.81 s | 79 ms (46 samples) |
| 10,000 | 5.69 s | 411 ms (12 samples) | 14.35 s | 73 ms (95 samples) |

All requested objects propagated successfully in these runs. At 10,000 objects the
response payloads totaled 9.84 MB / 27.14 MB for the two horizons. Whole-benchmark
peak RSS was 270 / 467 MiB, including TestClient and retained responses; this is not
server-only or GPU memory. One-hour geometric forecast requests overlapped bulk
sampling and completed in 2-4 ms. Small-sample p95 values are diagnostics, not
latency guarantees. See [performance](performance.md) for reproducible commands,
measurement definitions, and proposed targets.

The 10,000-object 600-second run exceeds the ten wall-clock seconds that it covers
at 60x playback. Use a smaller globe limit or slower playback on this fallback;
do not claim that all budgets keep up at maximum speed.

`npm run test:browser:catalog` was attempted, but Chrome failed at launch with
SIGABRT/EPERM. Desktop/mobile screenshots, actual WebGL FPS, framing and visual
sign-off remain unverified. The suite now exists and records budget comparisons,
actual renderer/counts, pixels, screenshots and real filtering/playback workflows
when run on a machine that permits Chrome execution.

## Manual Data Update Follow-Up

On 2026-10-15, added manual bundle-first startup, the local data updater, shared
cooldown/write protection, and disabled Weather/Galileo/Science starter bundles.
The original three sources remain enabled. The new records were downloaded from
CelesTrak and validated near their element epochs; acquisition times and hashes
are in the manifest. Current CLI tests cover bootstrap, partial-source updates,
rollback, failure/cooldown reuse, locks, validation and cache precedence. Re-run
`npm run check:release` passed for this follow-up: 107 backend tests passed, one
optional SDK test skipped, all frontend suites/type checks/build passed, and the
fresh-cache offline smoke passed. Optional starter hashes/propagation were also
validated. Browser launch remained blocked by SIGABRT/EPERM.
The verification table below records
the earlier release-preparation run, not a new clean install of every follow-up.

## Verification Record

Checks performed on 2026-10-12 with macOS ARM64, Node 22.22.2 and Python 3.13.
Other platforms and Python versions have not been clean-install verified here.

| Check | Result |
| --- | --- |
| Frontend clean install | Passed: new directory, no existing node_modules, npm ci |
| Frontend lock | Complete registry URLs and integrity hashes, including optional platform packages |
| Python clean install | Passed: new venv, no inherited site packages, pinned core requirements |
| Python dependency consistency | pip check passed |
| TypeScript and production build | Passed with freshly installed frontend packages |
| Complete automated release command | Passed in both working tree and isolated dependency install |
| Backend suite | 88 passed, 1 optional SDK test skipped in the fresh venv |
| Fresh-cache offline smoke | Passed: 207 bundled objects, 3 sources, local assets, exact position, adaptive buffer, track, both forecast modes |
| Real Uvicorn startup in isolated directory | Blocked: listening socket denied with Operation not permitted; TestClient startup passed |
| Secret-pattern scan | No obvious private keys or common credential tokens found in source; not a security audit |
| Browser desktop/mobile QA | Blocked: Chromium exits with SIGABRT/EPERM before tests run |
| Screenshots | Not captured; do not substitute illustrative images for app screenshots |
| Scene FPS, GPU memory, large-catalog latency | Unverified; do not claim 10,000-object rendering performance |
| Code license | Awaiting maintainer decision; asset licenses are documented separately |
| Commit, tag, release publication | Not created: git add was denied creating .git/index.lock; sign-off is also pending |

Direct npm/Python network access was restricted in this environment. Clean installs
used official-registry metadata and locally cached archives: npm verified package
integrity hashes, and Python wheels were verified against PyPI SHA-256 metadata.
This verifies dependency resolution and installation on the recorded platform, not
an unrestricted-network installation or dependency vulnerability audit.

`npm run smoke:offline` uses FastAPI TestClient and an isolated temporary cache.
It strips AI credentials and custom TLE configuration, disables bundle writes,
blocks external socket connections, and confirms shipped data stays unchanged.
It verifies application startup/routes, not production socket binding or WebGL.

## Metadata Performance Sanity Check

Temporary synthetic metadata, 200-row filtered page, single local run:

| Objects | Index build | Filtered query |
| --- | --- | --- |
| 1,000 | 0.007 s | 0.0011 s |
| 5,000 | 0.033 s | 0.0016 s |
| 10,000 | 0.069 s | 0.0029 s |

Returned pages were approximately 59.9 KB. These are SQLite/index timings only,
not SGP4, network latency, total process memory, or browser rendering benchmarks.
Repeat with `CATALOG_BENCH_OBJECTS=10000 npm run benchmark:catalog`.

## Final Browser Checklist

- [ ] Desktop: overview and close zoom, ground textures and terrain, night ground
  clarity at 0/50/100%, unchanged daytime/city lights, orbit direction and shadow.
- [ ] Mobile: readable controls, no overflow or overlapping labels, responsive
  catalog/inspector, usable camera gestures and settings scrolling.
- [ ] Toggle geography and geometric coverage; confirm legends/assumptions and
  absent optional assets do not interrupt tracking.
- [ ] Filters, watchlist, pinned selection, inspector, pause/seek/replay/live and
  timezone/DST behavior remain consistent.
- [ ] Observer settings, geometric/viewing forecasts, sky navigation and calendar
  export are usable with bundled data and no AI keys.
- [ ] Recovery browser fixture catches a React failure, reloads, confirms resets,
  and retains watchlist/location, including denied browser storage.
- [ ] Measure steady-state FPS, memory and buffer latency at 1,000/5,000/10,000
  displayed objects using a suitable test catalog. Record hardware, browser,
  quality, viewport, warm-up, duration and actual displayed/propagated counts.
- [ ] Capture actual desktop/mobile and night-ground screenshots after verification.

Run the app, then `npm run test:browser`, `npm run test:browser:earth`, and
`npm run test:browser:recovery`. Browser suites save images in ignored `artifacts/`.
Only copy reviewed screenshots into a committed docs image directory once they
exist; no screenshot links are added to the README until then.

## Repository And Publication

- [ ] Confirm a project code license; retain [asset attribution](../ASSETS.md) and
  the imagery's CC BY 4.0 notices. Do not assume the imagery license covers code.
- [ ] Run `npm run check:release` and review `git diff --check` and `git diff`.
- [ ] Review staged paths, including new source/tests/docs and package-lock.json.
  Exclude .env variants, caches, generated dist, node_modules, test artifacts,
  virtual environments and temporary fixtures outside scripts/fixtures.
- [ ] Commit reviewed project changes without reverting unrelated work.
- [ ] After browser/performance sign-off, move the changelog entry to the agreed
  release version/date and create an annotated version tag.
- [ ] Push only after reviewing the intended remote, branch and tag.

Do not tag or announce this candidate as fully verified while the recorded gates
remain open. Stopping feature work now is appropriate; public-release sign-off is
a separate action.

## Known Limits

- Public orbital elements and interpolation tolerances are not accuracy guarantees.
- Viewing opportunities omit brightness, weather, refraction and terrain blockage.
- Coverage rings use a spherical Earth and are not sensor/radio coverage guarantees.
- Night-ground enhancement and normal-map relief are display aids, not actual terrain.
- Classification is sparse and Unknown is intentional when evidence is absent.
- The optional assistant is a backend skeleton, not a default streamed chat feature.
- Deep-space tracking and collision-risk assessments are not implemented.
- Public hosting requires authentication, quotas, trusted proxy settings and operations
  work; local bundle writing must remain disabled on public deployments.
- Python dependencies currently emit deprecation warnings; optional live AI is untested.
