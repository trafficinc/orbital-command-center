# Data sources and bundled releases

[Documentation index](README.md)

## Three kinds of data

| Location | Purpose | Normally committed? |
| --- | --- | --- |
| `backend/data/sources.json` | Source definitions and enable/disable state | Yes |
| `backend/data/*.json` and `manifest.json` | Starter orbital records and acquisition metadata | Yes |
| `backend/.cache/catalog.sqlite3` | Downloaded snapshots and attempt timestamps | No |

DE421 and Earth textures are local calculation/rendering assets, not source-registry
entries. `demo.tle` is a historical test fixture. Neither is rewritten by bundle updates.

## Where to find satellite groups

Start with [CelesTrak's Current GP Element Sets](https://celestrak.org/NORAD/elements/).
It lists collections by constellation and mission category. Examples checked against
that directory on 2026-10-15:

| Collection | Registry `group` value | JSON download |
| --- | --- | --- |
| Weather | `weather` | [Weather JSON](https://celestrak.org/NORAD/elements/gp.php?GROUP=weather&FORMAT=json) |
| Galileo | `galileo` | [Galileo JSON](https://celestrak.org/NORAD/elements/gp.php?GROUP=galileo&FORMAT=json) |
| Starlink | `starlink` | [Starlink JSON](https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=json) |
| OneWeb | `oneweb` | [OneWeb JSON](https://celestrak.org/NORAD/elements/gp.php?GROUP=oneweb&FORMAT=json) |
| Space & Earth Science | `science` | [Science JSON](https://celestrak.org/NORAD/elements/gp.php?GROUP=science&FORMAT=json) |
| Amateur Radio | `amateur` | [Amateur Radio JSON](https://celestrak.org/NORAD/elements/gp.php?GROUP=amateur&FORMAT=json) |

For another collection, inspect its data link and copy the value after `GROUP=`.
Use that identifier in the registry, not the display name or full URL. Request
`FORMAT=json` explicitly: the directory may offer another format by default, and
the app's bundled sources require a JSON array, not CSV, XML, TLE text, or HTML.
See [CelesTrak's GP query documentation](https://celestrak.org/NORAD/documentation/gp-data-formats.php).
JSON also avoids the fixed-width TLE format's catalog-number limitations.

If you know an object's NORAD ID but not its collection, use CelesTrak's
[Search GP Groups by Catalog Number](https://celestrak.org/NORAD/elements/master-gp-index.php).
The current adapter supports GP `GROUP` queries only; individual `CATNR`/`NAME`
queries, supplemental GP endpoints, or another provider need adapter changes.

Respect [CelesTrak's usage policy](https://celestrak.org/usage-policy.php). Reuse
downloads and avoid requesting the same dataset more than once per two hours.
Manual downloads are outside this app's cooldown accounting. Stop and investigate
403/404 responses rather than repeatedly retrying them.

## Manual data commands

Starlink and OneWeb are included as enabled local bundles in `starlink.json` and
`oneweb.json`. To update just these constellations after stopping the backend:

```sh
npm run data:update -- --source starlink --source oneweb
```

Restart the backend to load them. Use **Filters > Sources** to isolate either
constellation. The globe display budget defaults to 2,000 objects and supports up
to 10,000; the searchable catalog can contain more objects than the globe displays.
Raising the budget increases propagation and rendering work; large-catalog frame
rates have not been verified on all hardware.

Manual updates are the default. Normal startup reads repository JSON and does not
download orbital records or prefer cached snapshots over those files. Stop the
backend before updating and restart afterward; refreshing the browser alone does
not load changed JSON.

Run from the repository root:

```sh
npm run data:update -- --list
npm run data:update -- --validate-only
npm run data:update -- --source stations
npm run data:update -- --source stations --source visual
npm run data:update -- --all
```

| Option | Behavior |
| --- | --- |
| `--list` | List enabled and disabled sources, files, and acquisition dates; no downloads |
| `--source ID` | Update one enabled source; repeat for several |
| `--all` | Update all enabled sources, not every available optional source |
| `--validate-only` | Check local OMM records, propagation near epochs, provenance and existing checksums; no network/cache/file writes |
| `--source ID --validate-only` | Validate an individual source, including a disabled starter bundle |
| `--data-dir PATH` | Advanced: use another registry/data directory; select an isolated `ORBIT_CACHE_PATH` when testing |

There is no force-download option. The updater uses the same SQLite attempt table
as automatic refresh, so recent successes and failed attempts both reserve a
two-hour cooldown. It reuses a valid cached download or existing bundle during
cooldown and prints whether each source was downloaded or reused, with its actual
acquisition date. Reusing a file does not make it newer.

All enabled data is validated before publishing. Only the selected source files
and manifest are replaced; other bundle bytes are left unchanged. Downloads that
succeed before a later source fails may remain in the cache, but no bundles are
published by that failed job. A subsequent command can reuse those downloads.
Staged writes restore originals on ordinary write failures and remove newly created
files on rollback. This is not crash-atomic; keep the process running until it ends.

CLI and in-app bundle saves share an exclusive `.bundle-update.lock`. Concurrent
jobs fail rather than compete. If a process crashes, inspect the lock's PID and
remove it only after confirming that process is stopped. Retained `.bundle-*`
backups reported after a rollback failure require manual recovery. A running server
also refuses to save over a manifest changed by the CLI; restart it first.

`ORBIT_OFFLINE=1` blocks update downloads, but not `--list` or `--validate-only`.
Unset `TLE_PATH` before downloading registered OMM sources. The CLI is an explicit
local maintainer action and does not require `ORBIT_ALLOW_BUNDLE_UPDATE`, a running
server, API keys, or AI packages. `PYTHON_BIN` can select the Python interpreter.

To restore the previous background-refresh behavior:

```sh
ORBIT_UPDATE_MODE=auto npm run dev
```

Auto mode uses cache-first startup and refreshes eligible enabled groups. In manual
mode the in-app Refresh catalog action returns current status, not a download or
hot reload. The opt-in Update bundled data button validates/saves the currently
loaded bundles without downloading; use the CLI for explicit network updates.

## Import and share a group: Weather example

Weather, Galileo, and Space/Earth Science are already registered with valid local
starter JSON and are currently enabled. They can be disabled to reduce catalog size.
No initial download or manifest editing is needed to enable these choices.

### 1. Enable the existing entry

Stop the backend. In `backend/data/sources.json`, change the existing Weather
entry to `"enabled": true`. Do not append a second Weather entry or change its
provider/group/file mapping:

```json
{
  "id": "weather",
  "name": "Weather satellites",
  "color": "#82c89a",
  "provider": "celestrak",
  "group": "weather",
  "bundle_file": "weather.json",
  "enabled": true
}
```

The optional alternatives are `galileo` / `galileo.json` and `science` /
`science.json`; enable their existing entries the same way.

### 2. Validate or explicitly refresh it

```sh
npm run data:update -- --source weather --validate-only
npm run data:update -- --source weather
```

The first command is offline/read-only. The second downloads only if eligible,
otherwise reuses validated data during cooldown. It automatically records true
acquisition time, source provenance, counts, checksums, and catalog revision.
Use the existing starter file without downloading if that is all you need.

### 3. Restart and inspect

```sh
npm run dev
```

Open **Filters** beneath catalog search, then **Sources > Weather satellites**.
Clear other filters if necessary. Inspect `/api/sources` and `/api/status` to
confirm configuration, active sources, dates, and `update_mode: "manual"`.

Provider groups are not purpose classifications: Weather-group objects may still
have Unknown purpose until evidence-backed classifications are supplied. See
[catalog classifications](catalog-filtering.md). Objects shared by several groups
are deduplicated, so totals need not grow by the number of records in the file.

### 4. Upload the complete change to your repository

```sh
npm run check:release
git diff -- backend/data
git status --short backend/data
```

Stage `sources.json`, `manifest.json` if changed, and every new or modified bundle
explicitly. Inspect `git diff --cached`, commit, and push to the intended branch
or submit a pull request. A GitHub web upload needs the complete consistent set,
not only a satellite JSON file. The app and CLI do not commit or push for you.

Do not upload cache databases, API keys, `.env` files, update locks, retained backups,
or downloaded HTML errors. Community checkouts receive the committed files and can
track offline without external API keys.

## Add a collection that is not registered yet

Find its identifier in the CelesTrak directory, then stop the backend and append a
unique source definition. For example, Amateur Radio uses `amateur`:

```json
{
  "id": "amateur",
  "name": "Amateur radio",
  "color": "#d6a878",
  "provider": "celestrak",
  "group": "amateur",
  "bundle_file": "amateur.json",
  "enabled": true
}
```

Before starting the server, bootstrap that selected source:

```sh
npm run data:update -- --source amateur
npm run data:update -- --source amateur --validate-only
npm run dev
```

The updater can create a missing selected bundle and its manifest entries. Other
enabled sources must already have matching bundles and acquisition metadata.
If the provider request fails, leave the backend stopped, correct the issue or
disable the incomplete new entry, and respect the retry cooldown. Do not create
fake records or stamp an older download with the current date.

There is no browser file-upload/import button. For a manually obtained file, use
the declared JSON filename and the original acquisition date in
`manifest.downloads[id]`, plus provider/group provenance in
`manifest.providers[id]`; preserve other metadata and regenerate it through a
validated bundle save. Prefer the CLI over this error-prone manual metadata step.

Each source accepts 1-20000 records, and the CelesTrak adapter rejects responses
over 10 MB. Large constellations need more propagation work and may exceed the
globe budget; do not assume 60 FPS. A one-off local TLE import is separate:
[TLE_PATH](operations.md#offline-and-local-tle-catalogs) replaces the active catalog
and disables bundle publication rather than appending a registry source.

## Registry format

The outer document has `version: 1` and a `sources` array. The default registry
contains enabled stations, bright objects, and operational GPS, plus disabled
Weather, Galileo, and Science starter sources. A single-source example:

```json
{
  "version": 1,
  "sources": [
    {
      "id": "stations",
      "name": "Space stations",
      "color": "#57e0d0",
      "provider": "celestrak",
      "group": "stations",
      "bundle_file": "stations.json",
      "enabled": true
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `id` | Stable internal identifier used by catalog filters and manifest metadata |
| `name` | Display name supplied to the frontend |
| `color` | Six-digit hexadecimal display color |
| `provider` | Registered adapter ID; `celestrak` is supplied |
| `group` | Provider-specific collection identifier, independent of internal ID |
| `bundle_file` | Plain JSON filename inside `backend/data/` |
| `enabled` | JSON boolean; defaults to true if omitted |

IDs use lowercase letters, digits, hyphens, and underscores and cannot be `all` or
`custom`. Names must be nonblank and at most 80 characters. Filenames cannot be
paths or replace `sources.json` or `manifest.json`. IDs and filenames must be
unique; filenames are compared case-insensitively. Enabled provider/group pairs
must also be unique. The registry permits 1-100 entries, with at least one enabled.
Unsupported providers and unknown configuration fields are rejected.

## Add a source

1. Append a registry entry with a unique ID, file, and enabled provider/group pair.
2. Obtain its initial normalized OMM JSON array and put it in the declared file.
   Do not create synthetic production records or relabel an unrelated collection.
3. Add the source's actual acquisition time under `downloads` in `manifest.json`.
   Use UTC with `Z` or an explicit offset. Never substitute the current time just
   because an old file was copied or renamed.
4. Record provider provenance under `providers`. For example, a source ID `my-source`
   uses `{"provider":"celestrak","group":"provider-group-id"}` as its value.
5. Restart the backend and inspect `/api/sources` and `/api/status`. Verify the new
   source appears and its catalog objects propagate near their element epochs.
6. Run a bundle update to regenerate counts, checksums, and revision, then commit
   the registry, manifest, and initial/newly updated data files together.

An enabled source needs its bundled file even if a cache entry exists. Missing data,
invalid OMM payloads, or missing acquisition dates fail startup with source context.
Legacy manifests without `providers` are supported; when provenance exists, its
provider/group must match configuration. When changing a provider or group, supply
matching bundled records and update that provenance too.

## Disable, remove, and reorder

Set `enabled: false` and restart to stop tracking, refreshes, and writes for that
source. Its existing file, metadata, and cache are preserved. Disabled sources do
not require their bundle file to exist. Re-enabling loads the bundle in manual
mode, or restores cache-first loading in auto mode.

Removing an entry stops its use but does not delete its stored data automatically.
Review unused files separately before deleting them. At least one configured source
must remain enabled. Source order determines which source owns an overlapping NORAD
ID; an object appears once even when several collections contain it.

## Cache and freshness

Manual mode reads bundled records regardless of cached orbital snapshots. Auto
mode prefers the latest cached snapshot, then falls back to bundled records.
CelesTrak cache keys are provider group IDs for compatibility with the
original cache; other adapters use `provider:group`. Renaming a display label or
internal ID does not change the underlying dataset. Changing the provider/group
selects a different cache identity.

Refresh eligibility is based on attempt time, not the age of individual elements.
Failed attempts also start the two-hour cooldown. Each successful source refresh
is independent; an upstream failure retains old data for that source. The cache
retains three snapshots per provider/group. Catalog revision describes records and
enabled source configuration; it is not an acquisition timestamp.

## Publish a new bundle

Stop the existing dev server and start the maintainer-enabled instance:

```sh
ORBIT_ALLOW_BUNDLE_UPDATE=1 npm run dev
```

Open Data & credits, choose Update bundled data, and confirm. The backend returns
an accepted job and the UI polls its status. Manual mode saves loaded bundles only.
With ORBIT_UPDATE_MODE=auto, eligible sources refresh first and sources on cooldown
reuse their existing validated records. Offline mode skips downloads:

```sh
ORBIT_ALLOW_BUNDLE_UPDATE=1 ORBIT_OFFLINE=1 npm run dev
```

Offline saving does not make records fresher. The manifest's `updated_at` is save
time; `downloads` preserves real acquisition times. Counts, SHA-256 checksums, and
provider provenance are generated for enabled sources. Disabled metadata is retained.

All active records are validated before publication, including propagation near
their epochs. Files are serialized deterministically, staged, backed up, and replaced
with the manifest last. An upstream or validation failure changes no bundled files.
Write failures attempt rollback; unrecoverable rollback reports the retained backup
directory. This is not crash-atomic across files. Avoid stopping the process mid-save.
The registry itself is never changed by this action.

Review and commit the modified source bundles and manifest. The button does not
commit, push, or publish a release. To verify a community checkout without using the
existing cache, use manual mode (the default), or a new cache path and offline mode:

```sh
ORBIT_OFFLINE=1 ORBIT_CACHE_PATH=/tmp/orbital-release-check/catalog.sqlite3 npm run dev
```

Choose a new path if that example has already been used. In auto mode a populated
cache takes precedence and would not verify newly shipped data. Stop another server first,
or set `PORT=8001`.

Bundle writing is disabled by default, rejects `TLE_PATH`, and is restricted to local
same-origin maintainer requests with a per-process token. Keep it disabled on public
deployments. [Operations](operations.md) describes the security boundary.

## Add a provider adapter

Implement `fetch(source)` in [providers.py](../backend/providers.py), or a module
imported there, and register an instance in `PROVIDERS` under its provider ID. Return
1-20000 normalized OMM dictionaries, not raw CSV, TLE text, or provider-specific JSON.
Use that provider ID in the registry only after the adapter exists.

The adapter owns its provider's request URL, authentication, conversion, timeout,
and payload-size restrictions. Provider secrets stay on the backend. The service
handles the shared cooldown, persistence, catalog reconstruction, and metadata.
Add mocked tests for success, malformed payloads, failures, cooldown, cache identity,
and offline startup. Propagation and the frontend should not need provider-specific
branches. Future weather/brightness plugins are a different extension point, not
orbital-element provider adapters.
