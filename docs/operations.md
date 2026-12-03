# Configuration and operations

## Environment variables

Export variables in the launching shell. `.env` files are not loaded automatically;
[backend/.env.example](../backend/.env.example) is a reference. Examples use POSIX syntax.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | Dev server port |
| `PYTHON_BIN` | `.venv/bin/python` if present, else `python3` | Dev/test interpreter |
| `ORBIT_OFFLINE` | Disabled | Exact value `1` blocks catalog downloads, including CLI |
| `ORBIT_UPDATE_MODE` | `manual` | Bundled records; `auto` enables cache-first background refresh |
| `ORBIT_CACHE_PATH` | `backend/.cache/catalog.sqlite3` | Writable SQLite cache |
| `TLE_PATH` | Unset | Replace active catalog with local TLEs |
| `ORBIT_ALLOW_BUNDLE_UPDATE` | Disabled | Exact value `1` enables local UI bundle writes |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Unset | Optional backend assistant |
| `APP_URL` | `http://127.0.0.1:8000` | Browser QA target |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE` | macOS Chrome if found, else Playwright browser | QA browser binary |

```sh
PORT=8001 ORBIT_OFFLINE=1 npm run dev
```

On Windows use the shell's environment syntax and set `PYTHON_BIN` to
`.venv/Scripts/python.exe`. Frontend installs use `npm ci`; Python's verified core
versions are in `requirements.lock.txt`, upgrade ranges in `requirements.txt`.

## Offline and local TLE catalogs

Manual startup reads committed bundles regardless of cache. Auto mode prefers
cached snapshots, falling back to bundles. Offline blocks downloads without changing
that precedence or making data newer. Installed dependencies, Earth textures, and
DE421 support offline runtime. Use a fresh `ORBIT_CACHE_PATH` to test cold-cache startup.

```sh
TLE_PATH=backend/data/demo.tle ORBIT_OFFLINE=1 npm run dev
```

`demo.tle` is a January 2014 reference fixture. TLE import accepts fixed-width two-line
records with optional names, verifies lengths/IDs/checksums, and rejects empty or
incomplete catalogs. Custom mode disables refresh and bundle writes. Registry and
required bundle initialization still runs.

## Run without development reload

Build before importing the app so static routes are installed:

```sh
npm run build
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Runtime ingestion assumes one process. Multiple workers require cross-process
coordination. Public hosting also needs authentication, quotas, request/compute limits,
rate limiting, TLS, trusted proxy configuration, and logs. Keep local bundle writing
disabled and its capability token private; loopback/origin checks are not hosted
administration authentication. Keep assistant credentials on the backend.

## Optional assistant

```sh
.venv/bin/pip install -r backend/requirements-ai.txt
```

Export `OPENAI_API_KEY` and `OPENAI_MODEL`, then restart. `POST /api/chat` uses the
existing orbital functions. It has no frontend panel, streaming, conversation history,
arbitrary-city resolver, or conjunction analysis. Missing SDK/configuration returns
503 for chat while tracking remains available.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Port occupied | Stop the existing server or use `PORT=8001`; inspect with `lsof -nP -iTCP:8000 -sTCP:LISTEN` |
| Frontend unchanged | Run `npm run build`, refresh, verify URL/port |
| Config/data unchanged | Restart backend after environment, registry, or bundle changes |
| Slow startup | Enabled bundles are validated and scientific libraries/DE421 loaded; reduce sources if needed |
| Invalid registry/data | Check reported source, filename, OMM payload, acquisition date, and provenance; see [data sources](data-sources.md) |
| Refresh does nothing | Manual mode returns status; use CLI and restart. In auto mode check offline/custom mode, `next_refresh_utc`, and `last_error` |
| Bundle button missing | Restart with `ORBIT_ALLOW_BUNDLE_UPDATE=1`, no `TLE_PATH`, using loopback URL |
| Bundle save failed | Check `bundle.last_error` and permissions; 202 means accepted, not completed. Preserve reported `.bundle-*` backups for recovery |
| No viewing windows | Try All passes; check observer, simulation time, thresholds, element age, and DE421 coverage |
| Sampling cannot keep up | Reduce globe limit or playback speed; 600 simulation seconds covers only ten real seconds at 60x |
| Browser QA cannot launch | Install Chromium or set its executable; sockets and subprocesses must be permitted |

### Frontend recovery screen

Reload preserves preferences. Error details shows a bounded escaped message; full
component diagnostics stay in the browser console. Reset display settings requires
confirmation and clears rendering preferences, globe budget, filters, and timezone.
Watchlist, observer, forecast settings, backend cache, and bundles remain intact.
Storage failure is reported; a partially completed reset may already have removed
some preferences. Reload remains available.

The boundary catches React render/lifecycle failures. Pre-React download/parse
failures, event-handler errors, and asynchronous/WebGL errors need console diagnosis.
For repeated failures, rebuild and verify the intended server URL.
