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

## Registry format

The outer document has `version: 1` and a `sources` array. The default registry
contains stations, bright objects, and operational GPS. A single-source example:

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
not require their bundle file to exist. Re-enabling restores cache-first loading.

Removing an entry stops its use but does not delete its stored data automatically.
Review unused files separately before deleting them. At least one configured source
must remain enabled. Source order determines which source owns an overlapping NORAD
ID; an object appears once even when several collections contain it.

## Cache and freshness

The running service prefers the latest cached snapshot, then falls back to bundled
records. CelesTrak cache keys are provider group IDs for compatibility with the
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
an accepted job and the UI polls its status. Eligible sources refresh first; sources
on cooldown reuse their existing validated records. Offline mode skips downloads:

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
existing cache, use a new cache path and offline mode:

```sh
ORBIT_OFFLINE=1 ORBIT_CACHE_PATH=/tmp/orbital-release-check/catalog.sqlite3 npm run dev
```

Choose a new path if that example has already been used. A populated cache takes
precedence and would not verify the newly shipped data. Stop another server first,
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
