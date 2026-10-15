# Configuration and operations

[Documentation index](README.md)

## Startup and configuration

Follow [Quick start](../README.md#quick-start) from the repository root. `npm run dev`
builds once and launches loopback Uvicorn with backend Python reload. Frontend edits
need another build and browser refresh; JSON configuration and environment changes
need a backend restart.

`backend/.env.example` is a reference. Neither the dev script nor backend automatically
loads `.env` files. Export variables in the launching shell; do not commit secrets.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | 8000 | Dev server port |
| `PYTHON_BIN` | `.venv/bin/python` if present, otherwise `python3` | Dev/test Python executable |
| `ORBIT_OFFLINE` | Disabled | Exact value `1` prevents catalog downloads |
| `ORBIT_UPDATE_MODE` | `manual` | `manual` reads committed JSON without background refresh/cache precedence; `auto` enables cache-first background refresh |
| `ORBIT_CACHE_PATH` | `backend/.cache/catalog.sqlite3` | Persistent cache database path |
| `TLE_PATH` | Unset | Active local TLE catalog instead of OMM propagation |
| `ORBIT_ALLOW_BUNDLE_UPDATE` | Disabled | Exact value `1` enables local bundle publication |
| `OPENAI_API_KEY` | Unset | Optional assistant credentials, backend only |
| `OPENAI_MODEL` | Unset | Optional assistant model selection |
| `APP_URL` | `http://127.0.0.1:8000` | Browser QA target, not application bind address |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE` | Installed macOS Chrome if found, otherwise Playwright browser | QA binary override |

Examples use POSIX shell syntax:

```sh
PORT=8001 ORBIT_OFFLINE=1 npm run dev
```

Windows users should use their shell's environment-variable syntax and set
`PYTHON_BIN` to `.venv/Scripts/python.exe`. Installing dependencies usually needs
internet access; offline runtime assumes packages are already installed.

## Offline and local TLE catalogs

Manual mode (the default) reads committed bundles even when an older/different cache
exists. Restart after `npm run data:update -- --all` to load changed files. Auto mode
uses the latest cache, then bundled records; `ORBIT_OFFLINE=1` disables network access
but does not change that auto-mode precedence or make data fresh. Offline also blocks
CLI downloads, while `--validate-only` remains available. Earth textures and DE421 are local. To test shipped data,
choose a previously unused cache path rather than deleting your normal cache.

```sh
TLE_PATH=backend/data/demo.tle ORBIT_OFFLINE=1 npm run dev
```

This example loads the historical January 2014 fixture. The importer accepts fixed-width
two-line records with optional name lines, checks lengths, matching IDs and checksums,
and rejects incomplete/empty catalogs. Registry and bundle initialization still runs.
Custom mode disables upstream refresh and bundle publication.

## Run without development reload

Build before importing the app so static asset routes are installed:

```sh
npm run build
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

This is a local run command, not a complete public deployment recipe. Cache storage
must be writable. Ingestion/cache coordination assumes one process; multiple workers
need cross-process coordination. Authentication, user tenancy, distributed jobs,
and per-user quotas are not implemented.

## Security boundary

Keep bundle writing disabled on public deployments. Loopback, Host, origin/fetch-site,
and capability-token checks protect a local maintainer workflow; they are not a hosted
administration authentication system. Do not reverse proxy that capability or expose
its status token to untrusted clients.

Public hosting needs appropriate authentication, request/body and compute limits,
rate limiting, TLS, trusted proxy configuration, and logs. Review forwarded client
addresses carefully. Assistant credentials never belong in frontend builds or commits.

## Troubleshooting

### Address already in use

Stop your existing server with Ctrl+C, or choose a different port. Inspect listeners
on macOS/Linux:

```sh
lsof -nP -iTCP:8000 -sTCP:LISTEN
```

If you recognize an orphan that you own, `kill <PID>` requests termination. Reload
mode can show a supervisor and child sharing a listener; inspect both before acting.
Do not terminate unrelated services. Prefer normal termination to `kill -9`.

### Slow reload or unchanged frontend

Startup imports scientific libraries, loads DE421, validates source configuration,
and reconstructs satellite objects. More sources increase that work. The dev script
does not continuously rebuild frontend files. Run `npm run build`, refresh, and
verify that the URL/port points at the intended server.

### Frontend recovery screen

A root React error boundary surrounds the app and timezone provider. Render and
React lifecycle failures show a recovery screen rather than unmounting the entire
interface to a blank page. Reload app preserves local preferences. Error details
shows a bounded, escaped message; full error/component diagnostics remain in the
browser console, with no remote reporting service.

Reset display settings requires confirmation and removes only rendering
preferences, globe object budget, catalog filters, and display timezone before
reloading. It does not clear the watchlist, observer location, forecast settings,
backend cache, bundled data, or source configuration. If browser storage rejects
the reset, the screen reports failure and retains the reload action. A partially
completed reset may already have removed some display preferences.

An error boundary does not catch script download/parse failures before React
starts, event-handler exceptions, or unhandled asynchronous/WebGL animation
errors. Network/forecast errors and unavailable optional assets keep their existing
local error states. The recovery screen is a fallback, not a substitute for fixing
the underlying bug. If reloading fails repeatedly, inspect Error details and the
browser console, then rebuild and confirm the intended server URL.

### Invalid registry or missing initial data

Read the source ID/path in the startup error. Check version, uniqueness, provider,
color, filename, OMM array, and manifest acquisition date. Changing provider/group
needs matching initial records and provenance. See [data sources](data-sources.md).

### Refresh does nothing

Check `update_mode` first: manual mode (default) returns status without downloading
or reloading files. Stop the backend, run `npm run data:update -- --all`, and restart.
Use `ORBIT_UPDATE_MODE=auto` to opt into the older background workflow. Also check
offline/custom mode, `next_refresh_utc`, and `last_error` in status. Failed
attempts also start cooldown. A normal refresh changes cache/runtime data, not
committed JSON. Registry and bundle-file changes require restart. In manual mode,
the opt-in bundle button saves current local records without a network refresh.

### Bundle button missing or publication fails

Restart with `ORBIT_ALLOW_BUNDLE_UPDATE=1`, without `TLE_PATH`, and use the loopback
URL. Already-running processes do not inherit new shell exports. Check write
permissions and `bundle.last_error`; 202 only means accepted. After unrecoverable
rollback, inspect the reported `.bundle-*` backups before deleting them. Do not
stop the process mid-publication.

### No viewing windows or unknown illumination

Try All passes to separate geometry from sunlight/darkness. Check observer, simulated
date, thresholds, element age, and DE421 availability/coverage. Neither solar conditions
nor geometric passes establish brightness or cloud conditions.

### Browser QA cannot launch

Install a Playwright browser or specify its executable. The environment must permit
browser subprocesses and sockets. Launch failure is a verification gap, not success.
QA uses software WebGL flags and writes screenshots to ignored `artifacts/`.
