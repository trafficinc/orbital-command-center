# Large-catalog performance

[Documentation index](README.md)

## Controls and counts

The catalog can contain more objects than the globe displays. In the catalog
sidebar, **Loaded** is the complete catalog, **Matching** is the filtered result,
and **Displayed** counts successfully sampled objects in that result with valid
time coverage. Failed propagation and an expired/wrong-revision buffer do not count
as displayed. The separately pinned selected object does not consume the filter
budget and is identified with **+ Selected object**.

**Globe limit**, immediately below those counts, controls the display budget.
The same preference is available in Display settings. The default remains 2,000;
options range from 100 to 10,000. A budget limit does not discard searchable data.
Sources, type, purpose, and orbital filters reduce both the list and globe set.
**Sampling** and unavailable counts distinguish a pending buffer from failed objects.

## Real-data API benchmark

Run with no other tests or benchmark processes competing for CPU:

```sh
npm run benchmark:orbital -- --output artifacts/orbital-benchmark-180.json
npm run benchmark:orbital -- --horizon 600 --output artifacts/orbital-benchmark-600.json
npm run benchmark:orbital -- --counts 1000 2000
```

The benchmark uses the enabled local bundles, an isolated temporary SQLite cache,
manual/offline mode, and FastAPI TestClient. It does not download data or require AI.
It measures service construction with a fresh cache, source filtering, display
queries, complete adaptive buffers, response bytes, exact readings during bulk
work, and one-hour geometric forecasts both during and after sampling. It reports
whether the concurrent forecast actually overlapped outstanding buffer jobs.
Each budget has one run. Exact readings are requested throughout sampling with
100 ms between completed requests, up to 300 samples; the report includes the
actual count and sampling window. This stresses the API more than the UI's 1 Hz
inspector. Small runs have few readings, so p95 is a diagnostic, not a production
latency guarantee. Repeat runs before making claims.

Counts default to 1,000/2,000/5,000/10,000. Requests include the selected object
within that total, use at most three concurrent API requests, and split IDs into
1,000-object batches. Buffers use unchanged 0.1 km selected / 1 km background
interpolation budgets relative to SGP4, not real-world orbital accuracy guarantees.

Reported startup excludes Python imports and process launch; filesystem caches may
already be warm. Peak RSS is the entire benchmark process's high-water memory,
including TestClient and retained responses, not server-only or GPU memory. The
report identifies whether the installed SGP4 package has its optional compiled
acceleration. This environment uses its supported pure-Python fallback.

## Browser benchmark and workflows

Start the app with Starlink and OneWeb enabled, then run:

```sh
npm run test:browser:catalog
```

Use `APP_URL` for a different port and `PLAYWRIGHT_CHROMIUM_EXECUTABLE` for another
Chrome/Chromium binary. The suite runs isolated desktop (1440x960) and mobile
(390x844) contexts, at device pixel ratio 1 and Balanced quality. It measures
1,000/2,000/5,000/10,000 budgets with three seconds of warm-up and six seconds of
sampling each. `CATALOG_BENCH_SECONDS=15` lengthens sampling. It records the actual
renderer string, application render FPS, frame intervals, sampled object counts,
GPU resource counts, and JS heap size when Chrome exposes it. GPU resource counts
are not GPU memory bytes, and browser heap estimates are not total process memory.

The default does not force software rendering. For reproducible software-rendered
functional checks, use `ORBIT_BROWSER_SOFTWARE=1`; do not report those timings as
hardware-accelerated performance. Record the physical machine/CPU/GPU separately.

The suite checks nonblank canvas pixels, screenshots, motion, overflow, Starlink,
OneWeb and combined-source filters, rapid source changes, pinned selection, 60x
playback, pause/seek exact-marker agreement, and a forecast after those interactions.
Outputs go to ignored `artifacts/catalog-browser.json` and `catalog-*.png`.
Review screenshots manually for framing, legibility, and overlaps. This suite is
separate from `check:release`, and cannot verify rendering if Chrome fails to launch.

## Scheduling and startup

Startup still validates every enabled bundle, including records that overlap
another group, before reusing the parsed SGP4 models in the assembled catalog.
First-source ownership, memberships, provenance, UTC epochs, and revisions remain
unchanged. Auto mode validates repository data even when selecting a cached group.

Bulk `/api/positions` work uses one dedicated worker per backend process and at
most four outstanding jobs, including the running job. Interactive exact readings,
searches and forecasts do not queue behind that worker. This isolates worker
capacity, not CPU: Python's GIL and response serialization can still add latency.
Overload returns 503 with `Retry-After: 1`; the UI uses its existing bounded retry.
Disconnects are polled at 50 ms intervals and stop queued/running work cooperatively
between objects. Cancelling an HTTP request cannot interrupt an individual SGP4
call. Cancelled partial results never enter the snapshot cache.

Inspector requests start before background batches. Changing only display filters
does not abort an otherwise valid inspector request. Generation/revision checks
still reject late responses, buffers remain bounded, and extrapolation stays off.
The GPU interpolation loop shares one elapsed-time calculation per frame instead
of parsing timestamps separately for every satellite.

## Performance gates

Keep the default budget at 2,000 until real-browser measurements are signed off.
Proposed targets on a recorded reference machine, not portable CI assertions:

- Fresh-cache service construction under 2 seconds.
- Filtered 200-row API pages under 100 ms.
- At 2,000 objects and 180-second buffers: complete sampling under 2 seconds and
  exact-reading p95 under 500 ms during sampling.
- At 10,000 objects: complete 180-second sampling under 8 seconds; measure and
  disclose exact-reading tail latency rather than assuming it matches idle latency.
- Desktop steady-state rendering at least 50 FPS at the default budget; mobile
  at least 30 FPS at its chosen budget, with a usable lower-budget fallback.
- No missing/duplicate batch IDs, stale-selection restoration, unbounded queue
  growth, or extrapolation; all scientific correctness tests continue to pass.

For recorded measurements and remaining browser gaps, see
[release readiness](release-readiness.md). High-speed 600-second buffers cost more
than normal playback; measure them separately rather than raising defaults. At
60x playback a 600-second buffer covers only ten wall-clock seconds. If sampling
takes longer, the UI correctly rejects expired coverage and can remain synchronizing;
reduce the globe limit or playback speed. The pure-Python fallback does not establish
that 10,000 objects can keep up at 60x.
