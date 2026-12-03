# Changelog

## Unreleased - Initial Local Release Candidate

- Large-catalog startup reuses validated SGP4 models. Bulk sampling has a bounded
  dedicated worker and cooperative cancellation, leaving interactive API capacity
  available. Catalog counts distinguish loaded, matching and sampled display sets,
  with a globe-limit control beside the filters. Real-bundle API and desktop/mobile
  browser benchmark tools record timings without claiming unverified rendering FPS.
- Manual bundle-first updates are now the default. `npm run data:update` supports
  listing, per-source/all-enabled downloads, offline validation and bootstrap;
  opt into the earlier automatic workflow with `ORBIT_UPDATE_MODE=auto`.
- Weather, Galileo and Science starter bundles are included; enable state is
  controlled by `backend/data/sources.json`. Updates share cooldown reservations
  and bundle-write locks, preserve unselected files, and require a backend restart
  to load the new records.

- Local-first React/Three.js satellite tracker with FastAPI, Skyfield, and SGP4.
- Bundled CelesTrak data, configurable sources, persistent caching, and opt-in
  local bundle updates without API keys or a required AI service.
- Indexed classification/source/orbit filters, virtualized catalog pages,
  explicit globe budgets, and batched adaptive position snapshots.
- Exact inspector readings, timeline playback, observer settings, geometric
  passes, potentially-visible windows, sky paths, and calendar export.
- Saved IANA timezone selection, daylight-saving-aware date entry and timeline;
  calculations and machine-readable timestamps remain UTC.
- Progressive 4K/8K Earth detail, terrain shading, adaptive markers, past/future
  orbit styling, optional geographic/coverage overlays, and night ground clarity.
- React error recovery with reload and confirmed display-preference reset.
- Reproducible frontend dependency lock, automated release checks, fresh-cache
  offline smoke verification, and a release checklist.

### Limitations

Browser visual verification, screenshots, and large-scene FPS/memory measurements
are pending in an environment that can launch Chromium. Interpolation budgets are
not real-world orbital accuracy guarantees. Forecasts exclude brightness, weather,
terrain obstruction, and conjunction probability. Coverage overlays and enhanced
night shading are illustrative. The assistant remains an optional backend skeleton.
Public hosting needs additional authentication and operational safeguards.
