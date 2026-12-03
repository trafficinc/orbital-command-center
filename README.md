![Orbital Command Center — Earth photographed by Apollo 17](docs/assets/readme-banner.png)

Fun little project I started to track/view Earth-orbiting satellites, built on a Three.js globe, inspect orbital telemetry, featuring replay time, and forecast passes over a location because SPACE IS FUN. Python, Skyfield/SGP4, bundled
orbital data, and a local solar ephemeris power the core without AI credentials.

![Application demo: globe playback, regional map detail, and pass forecasts](docs/assets/application-demo.gif)

## Quick start

Requires Node.js 22+ and Python 3.12+.

```sh
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.lock.txt
npm ci
npm run dev
```

Open **http://127.0.0.1:8000**. Interactive API reference: **/docs**.
`npm run dev` builds once and reloads Python changes. After frontend edits, run
`npm run build` and refresh. Restart for environment or source configuration changes.
Use `PORT=8001 npm run dev` for another port.

## Try it

1. Search for ISS or a NORAD ID; select an object to inspect it.
2. Choose Replay to run near the catalog epoch, or Live for current time.
3. Set an observer location and request All passes or Viewing opportunities.

Viewing opportunities check elevation, satellite sunlight, and observer darkness.
They do not establish naked-eye brightness or account for weather or terrain.
Live time does not imply fresh orbital elements; inspect element age before use.

## Offline use and updates

Dependencies must already be installed for offline use:

```sh
ORBIT_OFFLINE=1 npm run dev
```

Startup uses committed bundles by default. To download updated elements, stop the
backend, run the updater, then restart:

```sh
npm run data:update -- --list
npm run data:update -- --source stations
npm run dev
```

## Verification

```sh
npm run check:release
```

Browser checks require a running app; see [development](docs/development.md#verification).

## Reference

| Need | Guide |
| --- | --- |
| Controls, filters, timezone, rendering, exports | [User guide](docs/user-guide.md) |
| Environment variables, offline mode, troubleshooting | [Operations](docs/operations.md) |
| Source JSON, updates, providers, classification evidence | [Data sources](docs/data-sources.md) |
| HTTP requests, limits, response contracts | [API](docs/api.md) |
| Code map, calculation contracts, tests, benchmarks | [Development](docs/development.md) |

[Contributing](CONTRIBUTING.md) · [Roadmap](PLAN.md) · [Changelog](CHANGELOG.md) ·
[Asset attribution](ASSETS.md)
