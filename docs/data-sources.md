# Data sources and bundled releases

## Files and update commands

| Path | Contents | Commit? |
| --- | --- | --- |
| `backend/data/sources.json` | Source registry and enable state | Yes |
| `backend/data/*.json`, `manifest.json` | OMM bundles and provenance | Yes |
| `backend/data/classifications.json` | Curated classification assertions | Yes |
| `backend/.cache/catalog.sqlite3` | Snapshots, attempt times, indexes, provider assertions | No |

Stop the backend before updating; restart afterward. Default manual mode reads
bundles without background downloads. Inspect the registry or `--list` for current
source state rather than assuming optional groups are disabled.

```sh
npm run data:update -- --list
npm run data:update -- --validate-only
npm run data:update -- --source stations
npm run data:update -- --source starlink --source oneweb
npm run data:update -- --all
npm run dev
```

| Option | Behavior |
| --- | --- |
| `--list` | List sources/files/acquisition dates without downloads |
| `--source ID` | Update one enabled source; repeat for several |
| `--all` | Update all enabled sources |
| `--validate-only` | Check OMM, propagation, provenance, existing checksums without writes/network |
| `--source ID --validate-only` | Validate one source, including a disabled starter |
| `--data-dir PATH` | Alternate registry/data directory; use isolated `ORBIT_CACHE_PATH` for tests |

The CLI needs no running server, AI packages, or `ORBIT_ALLOW_BUNDLE_UPDATE`.
`ORBIT_OFFLINE=1` blocks downloads; list/validation still work. Unset `TLE_PATH`
before registered OMM downloads. `PYTHON_BIN` selects the interpreter.

## Add or enable a source

For existing entries, set `enabled` and restart; starter files can be used without
a download. To add a new collection, find its `GROUP` identifier in
[CelesTrak's directory](https://celestrak.org/NORAD/elements/), stop the backend,
and append an entry to the registry's `sources` array:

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

Bootstrap the missing selected bundle and manifest metadata before startup:

```sh
npm run data:update -- --source amateur
npm run data:update -- --source amateur --validate-only
npm run dev
```

Other enabled sources must already have valid bundles and acquisition metadata.
If bootstrap fails, correct it or disable the incomplete entry before startup;
respect the retry cooldown. Inspect `/api/sources`, `/api/status`, and Filters > Sources.

CelesTrak JSON URLs use
`https://celestrak.org/NORAD/elements/gp.php?GROUP=amateur&FORMAT=json`.
Other supplied group identifiers include `weather`, `galileo`, `science`, `starlink`,
and `oneweb`. For object-to-group lookup use the
[GP group index](https://celestrak.org/NORAD/elements/master-gp-index.php).
The adapter supports GP GROUP queries; CATNR/NAME and supplemental endpoints require
adapter changes. See [GP formats](https://celestrak.org/NORAD/documentation/gp-data-formats.php).

There is no browser file-upload control. A manual import needs a normalized OMM JSON
array in the declared file, original acquisition UTC in `manifest.downloads[id]`,
and `manifest.providers[id] = {"provider":"celestrak","group":"amateur"}`.
Use validated bundle saving to regenerate counts/checksums/revision. Never stamp an
old download with the current date or commit an HTML error as orbital data.

## Registry constraints

The outer document is `{"version":1,"sources":[...]}`.

| Field | Constraint |
| --- | --- |
| `id` | Unique lowercase letters/digits/hyphens/underscores; `all` and `custom` reserved |
| `name` | Nonblank, at most 80 characters |
| `color` | Six-digit hexadecimal color |
| `provider` | Registered adapter ID; supplied adapter is `celestrak` |
| `group` | Provider collection identifier |
| `bundle_file` | Unique plain JSON filename; case-insensitive uniqueness; no paths, registry, or manifest |
| `enabled` | Boolean; defaults to true |

Allow 1–100 entries, at least one enabled, unique enabled provider/group pairs,
and no unknown fields. Each enabled source requires a regular bundled file and
timezone-aware acquisition date even if cached data exists. When manifest provider
provenance exists, it must match configuration; legacy manifests without it are
supported. Changing provider/group requires matching records and provenance.
Each source accepts 1–20,000 records; the CelesTrak adapter caps responses at 10 MB.

Disabling excludes a source from tracking/downloads/writes while preserving its
file, metadata, and cache. Disabled bundles may be absent. Removing an entry does
not delete stored files. First enabled source in registry order owns overlapping
NORAD IDs; membership filters can still match other contributing sources. Labels,
colors, order, and enabled configuration participate in revision changes.

## Cache, cooldown, and publication

Auto mode opts into cache-first startup and background refresh:

```sh
ORBIT_UPDATE_MODE=auto npm run dev
```

Manual mode ignores cached orbital snapshots; Refresh catalog returns status without
downloading or hot reloading. Auto refresh checks eligibility every minute. CLI
and auto refresh share two-hour attempt reservations, including failures, with no
force-download option. Respect [CelesTrak's policy](https://celestrak.org/usage-policy.php);
manual external downloads are outside this accounting. Investigate 403/404 errors
before retrying. Reused data retains its actual acquisition time.

Cache retains three snapshots per provider/group. CelesTrak cache keys are group IDs;
other providers use `provider:group`. Display-label/internal-ID changes do not change
cache identity. Auto refresh updates successful groups independently and retains old
data on failure. CLI validates all enabled data before replacing selected bundles
and manifest; unselected bytes remain unchanged. Downloads cached before a later
failure can be reused even though that failed CLI job publishes no bundles.

CLI and UI saves share `.bundle-update.lock`. After a crash, inspect its PID and
remove the lock only once that process is stopped. A running server refuses to save
over a manifest changed by CLI; restart it. Files are deterministically serialized,
staged and backed up, with manifest replaced last. Ordinary write failures roll back;
unrecoverable rollback reports retained `.bundle-*` backups. Preserve those for
manual recovery. Saving is not crash-atomic; let it finish.

### Publish a new bundle

For the optional local UI action, restart with:

```sh
ORBIT_ALLOW_BUNDLE_UPDATE=1 npm run dev
```

In Data & credits, choose Update bundled data and confirm. Manual mode saves loaded
records; auto mode first refreshes eligible sources. Offline saving skips downloads.
Poll job completion: accepted does not mean saved. `updated_at` records save time;
`downloads` keeps acquisition times. Enabled counts, SHA-256 checksums, provider
provenance, and revision are generated; disabled metadata remains. Registry,
classifications, `demo.tle`, and DE421 are not rewritten.

This action rejects custom TLE catalogs and requires loopback/local host, same-origin
checks, and a per-process capability token. Keep it disabled on public deployments.

```sh
npm run check:release
git diff -- backend/data
git status --short backend/data
```

Review and commit the registry, manifest, and changed bundles together. Neither CLI
nor UI commits/pushes. Exclude cache, locks, backups, secrets, and `.env` files.
Fresh community checkouts use committed data offline. For an isolated runtime check,
use `ORBIT_OFFLINE=1` with a new `ORBIT_CACHE_PATH` and an unused port.

## Classification evidence

Curated assertions live separately in `backend/data/classifications.json`:

```json
{
  "version": 1,
  "records": [{
    "satellite_id": "25544",
    "object_type": "payload",
    "purposes": ["science", "crewed_station"],
    "source": {
      "name": "NASA: From Outpost to Orbiting Laboratory",
      "url": "https://www.nasa.gov/missions/station/iss-research/from-outpost-to-orbiting-laboratory/"
    },
    "classified_at": "2026-10-12"
  }]
}
```

`classified_at` is assertion date. Evidence needs a name and HTTP(S) URL. Empty
purposes mean Unknown; conflicting known types yield Unknown plus a conflict flag.
Purposes merge as positive tags; assertions stay inspectable/exportable. Names,
altitude, and orbital groups do not establish purpose or operational status.

## Provider adapters

Implement `fetch(source)` and register an instance in
[providers.py](../backend/providers.py) `PROVIDERS`. Return 1–20,000 normalized OMM
dictionaries. The adapter owns URL/authentication/conversion/timeouts/payload caps;
the service owns cooldown, persistence, catalog rebuild, and metadata. Mock success,
malformed data, failures, cooldown, cache identity, and offline startup in tests.

An optional `classifications(source)` method returns assertions in the format above.
They are validated and persisted with successful refreshes. Omitting the method
preserves earlier assertions. Disabled sources' provider assertions are excluded;
curated assertions can still apply. Offline restarts restore both stores. Publishing
provider assertions into the curated file is a separate maintainer action.
Brightness/weather plugins are a separate future extension from orbital providers.
