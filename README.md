# Orbital Command Center

A Three.js satellite tracker with a Python orbital engine. Explore Earth-orbiting
objects, inspect telemetry, scrub UTC time, and predict viewing opportunities over a
location. The complete tracking workflow runs without AI packages or API keys.

## Quick start

Requires Node.js 22+ and Python 3.12+.

```sh
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.lock.txt
npm install
npm run dev
```

Open **http://127.0.0.1:8000**. Interactive API docs are at `/docs`.
The lock file records the verified core dependency set. `backend/requirements.txt`
contains broader compatibility ranges for deliberate dependency upgrades.
`npm run dev` builds the frontend and starts FastAPI with backend reloading.
After frontend edits, run `npm run build` and refresh the browser.
Use `PORT=8001 npm run dev` if port 8000 is occupied. `PYTHON_BIN` can select a
different Python executable. On Windows, set it to `.venv/Scripts/python.exe`.

## Included workflows

- Textured Earth with Sun-driven day/night lighting and GPU-interpolated satellite positions.
- Satellite search, orbital-group filters, watchlist, and an exportable catalog table.
- Canvas selection, camera controls, selected-object telemetry, and a sampled orbital track.
- UTC timeline with pause/play, playback speeds, date selection, snapshot replay, and live time.
- Observer city presets, coordinates, globe picking, and browser geolocation.
- Geometric and potentially visible pass forecasts with elevation/darkness thresholds, sky paths, pass-time navigation, and calendar export.
- Persistent display settings and watchlist; data sources, age, and offline status are visible.

## Data and offline operation

The repository includes CelesTrak OMM snapshots downloaded on October 11, 2026:
space stations, bright objects, and operational GPS satellites. They contain 207
unique catalog IDs, including objects attached to space stations. No synthetic
satellites are added. The snapshot manifest records acquisition time separately
from each object's element epoch.

The backend refreshes these groups in a background thread when eligible, at most
once per two-hour interval, including failed attempts. SQLite preserves the latest
three snapshots per group and refresh timestamps in `backend/.cache/`. Network
failure keeps the last usable catalog. The default cache supports one server
process; distributed ingestion coordination is outside v1.

```sh
ORBIT_OFFLINE=1 npm run dev
```

Offline mode uses cached or bundled data and local Earth textures and solar
ephemerides. **Replay** sets simulation time near the ISS element epoch. An old
snapshot automatically starts near its epoch rather than at current UTC. **Live**
selects current wall-clock time; it does not imply newly downloaded elements.

Set `TLE_PATH` to import a local fixed-width 2-line or named 3-line catalog, then
restart the server. The historical `backend/data/demo.tle` remains a January 2014
reference fixture used by tests; it is not the default catalog.

Positions are propagated with Skyfield/SGP4 and returned in Earth-fixed ITRS
kilometers. The frontend maps ECEF `(x,y,z)` to Three.js `(x,z,-y)` and normalizes
by 6378.137 km. Rendering uses adaptive per-object samples, checked against SGP4
at quarter, midpoint, and three-quarter positions. Interpolation targets are 100 m
for the selected object and 1 km for other objects, with a safety margin. These
are numerical interpolation targets, not guarantees of real-world orbital accuracy.
Buffer length adapts to playback speed and measured request latency (120-600
simulation seconds); samples remain dense even at 60x. Valid buffers remain visible
while replacements load, and expired positions are hidden rather than extrapolated.

Inspector readings and exports come directly from Python SGP4, not interpolation.
During playback they update at most once per wall-clock second and display their
actual sample UTC. Pausing, seeking, or selecting an object requests an exact sample;
when paused, the selected marker uses that same sample. Observer elevation, azimuth,
range, sunlight, and solar altitude use the same geometry as the forecasts. Responses
from superseded selections, seeks, observer settings, or catalog revisions are discarded.
ECEF positions use ITRS; the reported speed is the GCRS inertial velocity magnitude.
Tracks are
sampled rather than continuous precision ephemerides. A seven-day age threshold
is an illustrative stale indicator, not an accuracy guarantee.

## Updating bundled data

Maintainers can save the active catalog into the repository's starter data. Stop
your existing development server, then enable this local-only action:

```sh
ORBIT_ALLOW_BUNDLE_UPDATE=1 npm run dev
```

Open **Data & credits**, choose **Update bundled data**, and confirm. The job
refreshes eligible groups using the existing two-hour provider cooldown, validates
all orbital records and propagation near their epochs, and saves
`backend/data/stations.json`, `visual.json`, `gps.json`, and `manifest.json`.
During cooldown it saves the current validated records without another download.
With `ORBIT_OFFLINE=1`, it saves cached or bundled records without network access.
Acquisition dates stay unchanged unless data was actually downloaded; the bundle's
save time is recorded separately. The manifest includes counts, SHA-256 checksums,
and a revision. Static JSON serialization is deterministic.

Downloads or validation failures leave the shipped files untouched. Files are
staged and backed up before replacement, with rollback on write failures. This
is not a crash-atomic, multi-file transaction: avoid shutting down during saving.
The historical `demo.tle` and solar ephemeris are never modified. Commit and push
the four updated files to distribute them; the button does not publish to GitHub.
Fresh checkouts run with the committed bundle without API keys or internet access.

The action is disabled by default, rejects custom `TLE_PATH` catalogs, and requires
a loopback client, local host, same-origin request, and per-process capability token.
Do not enable it on public deployments or reverse-proxy it to untrusted clients.
The destination paths are fixed; callers cannot choose files to overwrite.

## Viewing opportunities

The forecast panel offers **All passes** and **Viewing opportunities**. A potential
viewing interval requires the satellite to be above the chosen minimum elevation,
illuminated by the Sun, and the Sun to be below the selected altitude at the
observer. The default darkness threshold is -6 degrees; 0, -12, and -18 are also
available. Observer elevation is a WGS84 ellipsoidal height in meters, defaulting
to zero. Solar altitude uses apparent coordinates with no atmospheric refraction.

Each geometric pass can contain multiple viewing intervals. The backend searches
conditions at one-second initial spacing and refines transitions to 0.25-second
numerical tolerance; this is not a guarantee of observed timing accuracy. It
reports interval duration, entry/exit directions, a maximum found within the usable
interval, and a sampled observer sky path. The globe colors illuminated and shadowed
segments separately. Clicking a forecast selects its best moment; the sky chart
also lets you inspect a time and jump to it on the globe.

Calendar exports use the currently selected forecast mode: full geometric intervals
or individual viewing windows. Events include direction, maximum elevation, location,
element epoch/age, and clipping reasons. Boundaries are flagged when a pass starts
or ends outside the search window; multiple culminations are retained. The stale
flag covers the greatest element age across the entire forecast window.

These are **potentially visible** opportunities. Brightness, clouds, weather, and
terrain obstructions are not evaluated. Brightness estimates and weather integration
can later be supplied by optional plugins, as documented in [AGENTS.md](AGENTS.md).
Missing plugins do not disable the core forecast. Missing solar ephemerides leave
geometric forecasts available and return an explicit error for viewing predictions.
The tracker covers Earth-orbiting objects, not JWST or collision-risk assessments.

## API

| Route | Purpose |
| --- | --- |
| `GET /api/status` | Catalog revision, sources, acquisition times, refresh state |
| `GET /api/catalog?query=...&group=...` | Name/ID lookup and group filtering |
| `GET /api/satellites` | Catalog metadata |
| `POST /api/catalog/refresh` | Request a background refresh respecting cooldown |
| `POST /api/catalog/bundle` | Opt-in local maintainer job to update bundled JSON; status in `/api/status` |
| `POST /api/positions` | Adaptive position buffers, sampled Sun directions, per-object errors; legacy two-point mode retained |
| `GET /api/satellites/{id}/position?timestamp=...` | Exact propagated coordinates; optional observer geometry |
| `GET /api/satellites/{id}/track?timestamp=...` | Bounded sampled orbital track |
| `POST /api/passes` | Geometric passes or potentially visible intervals over observer coordinates |

All input timestamps require a timezone. The API caps legacy snapshot intervals at
120 seconds, adaptive horizons at 600 seconds, requested ID lists at 1000, tracks
at 361 samples, and pass windows at
72 hours. The current UI forecasts 24 hours and shows one selected track.

`/api/positions` accepts `adaptive: true`, `horizon_seconds` (30-600), and
`selected_satellite_id` (must be included when restricting `satellite_ids`). Each
object returns `offsets_seconds`, `ecef_km`, and interpolation-check metadata. Failed
propagations or sampling limits are explicit per-object errors, not relaxed budgets.
The exact position endpoint accepts paired `lat`/`lon` and `observer_elevation_m`.

`/api/passes` accepts optional `visibility_mode` (`geometric` or
`potentially_visible`), `sun_max_altitude_deg` (-18 through 0), and
`observer_elevation_m` (-500 through 9000). Existing callers default to geometric
mode. Responses preserve the geometric boundaries and add `viewing_windows`, sky
paths, best moments, boundary reasons, excluded-pass counts, and the evaluated
criteria. `brightness_evaluated` and `weather_evaluated` remain false.

## Verification

```sh
npm run typecheck
npm run build
npm run test:forecast
npm run test:orbital
npm run test:bundle
.venv/bin/python -m pytest backend/tests -q
```

With the app running, browser QA exercises desktop and mobile views, canvas
pixels, motion, camera dragging, search, forecast modes, darkness controls, sky paths,
exports, and display settings:

```sh
npx playwright install chromium
npm run test:browser
```

On macOS, the browser check uses installed Google Chrome when available.
Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use another Chromium binary or `APP_URL`
to test another port. Screenshots are written to ignored `artifacts/`.
Browser verification needs an environment that permits listening sockets and
browser subprocesses. Rendering performance at 10,000 objects is not yet measured.

## Optional assistant

The optional Python tool-calling skeleton is retained in `backend/agent.py`.
It has no default frontend panel and is not involved in tracking or forecasts.

```sh
.venv/bin/pip install -r backend/requirements-ai.txt
```

Export `OPENAI_API_KEY` and `OPENAI_MODEL` to enable `POST /api/chat`.
Without these or the optional SDK, chat returns 503 while tracking remains usable.
This add-on does not yet include streamed chat, conversation history, or a geocoder.

## Assets and architecture

See [ASSETS.md](ASSETS.md) for source attribution and [PLAN.md](PLAN.md) for the
architecture and roadmap. FastAPI serves the built React/TypeScript frontend and
the orbital API from one origin; no frontend secrets or separate proxy are needed.
Hosted deployment requires a Python-capable server. The default app binds to
loopback for local use; authentication and per-user rate limits are needed before
exposing it as a public service.
