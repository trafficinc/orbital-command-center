# Orbital Command Center: version 1

This document records the roadmap and design goals. For the current implementation,
use the [documentation index](docs/README.md), [architecture](docs/architecture.md),
and [API reference](docs/api.md).

## Implementation status

Core implementation is present: React/TypeScript and Three.js globe, search,
catalog table, watchlist, telemetry, selected track, UTC timeline, observer controls,
pass forecasts and exports, OMM ingestion, and persistent SQLite snapshots.
FastAPI serves the built frontend from the same origin. The frontend uses esbuild
instead of Vite to keep one server and one startup command.

Viewing opportunities are implemented using satellite illumination, observer solar
altitude, and elevation thresholds. Passes can contain multiple viewing intervals,
each with a restricted peak, directions, duration, and interactive sky path. Forecast
modes, observer elevation, darkness controls, globe illumination coloring, and
calendar exports use these results. Brightness and weather remain optional future
plugin integrations described in AGENTS.md.

Exact inspector readings, adaptive position buffers, and bounded large-catalog
batching are implemented. A validated source registry now controls ingestion,
bundle files, labels, and colors. Provider adapters are separate from propagation.
Local opt-in bundle publication validates, stages, and backs up repository data.

The curated bundled catalog contains real objects; acquisition dates and counts
are in `backend/data/manifest.json`. Backend tests, TypeScript
checking, and a production bundle have passed. Desktop/mobile browser QA is supplied
in `scripts/browser-check.mjs`; Chromium launch was blocked in the implementation
environment. The user has verified the base interface in a browser; newer workflows
still need full browser QA in an environment that permits Chromium launch.
A 10,000-object benchmark and optional assistant UI are
still future work; AI is not a core release dependency.

## Product boundary

Ship a full-screen Three.js Earth with satellite search, selection, orbit tracks,
an observer marker, a UTC timeline, and a pass-prediction panel. All core workflows
must work through direct controls with no AI dependencies, account, or API key.
An optional assistant can later invoke the same Python functions as the UI.
Start with ISS and a curated group of 100-500 Earth-orbiting
objects; measure 10,000-object rendering separately. Target smooth interaction
on an ordinary laptop, with a reduced mobile quality setting.

Use charcoal surfaces, white text, cyan selection, magenta tracks, and amber
data-age indicators. The globe owns the main viewport; a compact search/results
panel and collapsible inspector surround it. Show chat only when the optional
assistant is enabled. Use properly licensed Earth
day/night textures with attribution, restrained atmosphere shading, Sun-driven
lighting, and bloom restricted to selected objects. Selection must be readable
without relying on color alone.

## Architecture

```text
React + TypeScript + esbuild
  Three.js -> GPU point cloud + selected track
  shared UTC clock -> timeline, globe, inspector
  search + observer + pass panel -> FastAPI

FastAPI / Python
  source registry -> provider adapters -> SQLite raw snapshots + bundled OMM files
  Skyfield / SGP4 -> positions, sampled tracks, geometric passes
  scheduled ingestion -> CelesTrak OMM JSON + legacy TLE import

Optional assistant (installed and configured separately)
  chat -> OpenAI tool loop -> existing orbital functions -> structured results
```

Esbuild is sufficient for this client-side tool. Add Next.js only if server-rendered
pages become a product requirement. SQLite stores raw OMM snapshots and acquisition/
attempt times, plus indexed catalog metadata, memberships, purposes and classifications.
Filtered search, pagination, virtualized lists and independent globe budgets are
implemented; aliases are not. A vector database adds little to orbital
lookup; defer semantic document retrieval until there is a document corpus.

### Rendering and time contract

Implemented exact inspector readings and adaptive buffers:

- Direct SGP4 inspector samples carry UTC, catalog revision, frame, units, and observer geometry.
- Playing samples update at most once per second; pause/seek/select resynchronize immediately (rapid seeks coalesce for 100 ms).
- A paused selected marker uses the exact inspector sample; forecast navigation requests the same UTC and observer geometry.
- Adaptive per-object samples target 100 m selected / 1 km background interpolation error, checked at quarter/mid/three-quarter intervals with a safety margin.
- Buffer horizons grow with speed and measured latency; prefetch retains valid positions and never extrapolates beyond coverage.
- Cancellable single-flight requests, generation guards, and revision checks prevent stale responses from replacing current state.
- Regression coverage includes dense LEO/MEO/eccentric SGP4 comparisons, forecast consistency, delayed selection/seek/pause responses, observer changes, and 60x prefetch.

Rendering principles:

- Python owns propagation; never derive orbital coordinates from generated text.
- Every result includes UTC, element epoch, source, frame, units, and data age.
- Use Earth-fixed ITRS coordinates for a stationary textured globe. Map ECEF
  `(x, y, z)` to Three.js `(x, z, -y)`, consistently for tracks and markers.
  Normalize kilometers by a declared Earth radius; retain WGS84 for calculations.
  Verify texture longitude alignment with known geographic landmarks.
- Adaptive buffers provide per-object samples with coherent UTC coverage and revision.
  Interpolate bracketing samples on the GPU; exact inspection and passes use Python.
  The legacy two-point API remains available but is not the UI's sampling mode.
- Use a single `THREE.Points` buffer for the catalog. Use a separate selected
  marker and one track, capped at a few hundred samples. Never render every orbit.
- Version snapshots by catalog revision, UTC, and frame. Omit failed propagations
  with explicit per-object errors, keeping ID-to-buffer mappings stable.

## Milestones

| Step | Deliverable | Exit check | Estimate |
| --- | --- | --- | --- |
| 1 | Python catalog, propagation, passes, offline fixture | Reproducible results near the fixture epoch; invalid times rejected | 1-2 days |
| 2 | Three.js globe, search, picking, selected orbit, inspector | Correct longitude alignment and readable mobile layout | 2-3 days |
| 3 | Observer picker, pass panel, shared timeline, live OMM ingestion/cache | UI and API agree at a fixed UTC; stale/offline states work | 2 days |
| 4 | Profiling, screenshots, reproducible demo, README | Complete tracker works with no AI SDK or keys; desktop/mobile checks pass | 1-2 days |
| Optional | Assistant tools, streamed chat, camera highlighting | ISS pass question invokes a tool; provider failure leaves tracking usable | 1-2 days |

Estimated core total: 6-9 working days for one developer, excluding production
hosting. The optional assistant adds 1-2 days after the core release.
The core code now implements steps 1-3 and the offline/startup portion of step 4.
Browser verification and performance measurements remain part of step 4.

### API expansion after the starter

Catalog search, bounded position buffers, selected tracks, and source/bundle routes
are implemented; see the [API guide](docs/api.md). Classified, revision-bound paginated
queries and bounded position caches are also implemented. Future work can expand
classification coverage, aliases and measured large-catalog performance.
The optional assistant can extend its existing chat route with:

- `POST /api/chat/stream` using fetch streaming with SSE framing. Emit `tool_start`,
  `tool_result`, `text_delta`, `error`, and `done`; support cancellation and heartbeat.

Run propagation in a bounded worker pool as load increases. Keep ingestion outside
request handlers. Cache identical propagation windows and coalesce refreshes.
Download each GP group at most once per two-hour update; persist snapshots and
back off on upstream errors. Return cached data with its actual age, never silently
substitute fresh-looking timestamps. Set request caps, provider timeouts, and
assistant call budgets before exposing a public demo. Keep provider keys server-side.

### Optional assistant behavior

Install the provider SDK separately and load it only for configured chat requests.
Keep satellite search, location selection, pass prediction, and timeline controls
available directly. A disabled or failing assistant must never block the tracker.

Expose `get_satellite_position` and `calculate_next_passes`. Match names to catalog
IDs; expand alias resolution before loading large catalogs instead of sending the
whole catalog to the model. Supply the UI's observer and clock in each conversation.
Use a place resolver or explicit map selection for named cities; ask when location
is ambiguous. Tool results drive highlighting directly, independent of chat prose.

Keep conjunction analysis out of v1: estimated proximity from public elements does
not establish collision probability. JWST also needs a separate deep-space ephemeris
integration, not the Earth-orbiting SGP4 workflow. Viewing-opportunity filtering now
uses the bundled Sun ephemeris, satellite illumination, and observer darkness.
Brightness estimates and weather integration can later be added through optional
plugins; the core forecast remains available without them.

## Release checks

Check orbit propagation against a published reference case, pass-window boundaries,
stale elements, bad catalog records, timezone handling, and unknown IDs. Verify core
startup and tracking with the AI SDK absent. For the optional add-on, exercise
tool dispatch with a fake provider before a credentialed smoke test.
Use Playwright screenshots at desktop/mobile sizes; inspect canvas pixels and
verify camera motion, picking, asset loading, timeline seeks, and the pass panel.
Check chat selection separately when the optional assistant is enabled.
Record measured FPS, object count, device, and resolution before claiming speed.

Make the repository easy to try: an offline demo, one-command startup, a short
screen recording of actual interactions, architecture and API docs, asset/data
attribution, a license chosen by the owner, and focused contribution tasks.
These improve usefulness and discoverability; star counts cannot be guaranteed.

## Primary references

- Three.js Points: https://threejs.org/docs/#Points
- Skyfield satellite propagation, OMM imports, and passes: https://rhodesmill.org/skyfield/earth-satellites.html
- CelesTrak update policy: https://celestrak.org/usage-policy.php
- OpenAI function calling: https://developers.openai.com/api/docs/guides/function-calling

