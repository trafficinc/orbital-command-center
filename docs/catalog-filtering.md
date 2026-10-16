# Large catalogs and classifications

[Documentation index](README.md)

## Catalog, pages, and globe

SQLite indexes catalog metadata when orbital data is rebuilt. Search returns bounded
pages; lists/tables virtualize fixed-height rows with overscan. The globe receives a
separate display set from the same filters, independent of the current page. The
catalog sidebar's **Globe limit** and Display settings offer a 100-10000 object
budget, default 2000. Counts distinguish loaded, matching, and successfully sampled
displayed objects. A budget limit is explicit, not a silent catalog truncation. Selection
can be pinned in addition to the budget and remains inspectable outside filters.

Categories combine with AND; selected values within a category combine with OR:

- Substring name/NORAD search, source memberships, and watchlist IDs.
- Object type: payload, rocket body, debris, Unknown.
- Purpose: communications, navigation, weather, Earth observation, science, crewed
  station, Unknown. Objects can have multiple purposes.
- Inclination, period in minutes, and maximum absolute element age in days.

Age is relative to simulation time, in five-minute UI buckets. Without an age filter,
clock ticks do not disturb browsing. Next/previous arrows navigate 200-record pages.
Sorting has stable NORAD tie-breakers. Filter settings persist locally; search text
does not. Catalog export walks all matching pages, not just visible rows, with an
explicit 100000-record cap. Revision changes stop the export rather than mix datasets.

## Classification evidence

`backend/data/classifications.json` is a separate curated assertion bundle, never
rewritten by orbital bundle publication. Initial coverage is ISS and Hubble, with
NASA evidence links. Other objects remain Unknown. Names, altitude and orbital-source
groups do not establish type/purpose; operational/decommissioned status is not inferred.

```json
{
  "version": 1,
  "records": [
    {
      "satellite_id": "25544",
      "object_type": "payload",
      "purposes": ["science", "crewed_station"],
      "source": {
        "name": "NASA: From Outpost to Orbiting Laboratory",
        "url": "https://www.nasa.gov/missions/station/iss-research/from-outpost-to-orbiting-laboratory/"
      },
      "classified_at": "2026-10-12"
    }
  ]
}
```

`classified_at` is assertion date, not orbital-element freshness. An empty purpose
list means Unknown. Evidence requires a name and HTTP(S) URL. Conflicting known types
yield Unknown and a conflict flag; purposes merge as positive, nonexclusive tags.
All assertions remain available in the inspector and catalog exports.

An orbital adapter may implement `classifications(source)` returning this record
format, one assertion per satellite in its dataset. Assertions are validated and
persisted in a separate SQLite table alongside the successful refresh transaction.
An adapter without that method does not erase previous classifications during element
refreshes. Disabled sources' provider assertions are not loaded; curated assertions
can still apply to objects from other active sources. Offline restart restores both
stores. Publishing provider assertions into a community classification file is a
separate maintainer task, not automatic orbital bundle publication.

## Query contract

`POST /api/catalog/search` accepts filters, `limit` (1-500), `cursor`, and optional
expected `catalog_revision`:

```json
{
  "sources": ["stations", "visual"],
  "object_types": ["payload"],
  "purposes": ["science", "crewed_station"],
  "inclination_min": 0,
  "inclination_max": 180,
  "max_age_days": 7,
  "as_of": "2026-10-11T05:00:00Z",
  "sort": "name",
  "direction": "asc",
  "limit": 200
}
```

Other fields are `query`, `period_min`, `period_max`, and `ids`. IDs are null for
unrestricted results, or up to 10000 watchlist strings; an empty list matches nothing.
Empty category lists are unrestricted. Responses include `total`, `matching`, `offset`,
`next_cursor`, `as_of`, orbital `revision`, metadata `catalog_revision`, and classified
`satellites`. The cursor freezes the age instant when none was supplied. Filter/revision
changes return 409 and require restarting pagination; malformed cursors return 422.
Page limits may change without invalidating the cursor.

`POST /api/catalog/display` takes the same filters plus `budget` (100-10000), not a
cursor/page limit. It returns bounded metadata, `displayed` and `truncated`. The client
propagates only that set plus pinned selection, in 1000-ID batches.
The API's `displayed` is the number of selected metadata records; the UI's
**Displayed** count excludes failed propagation and expired orbital buffers.
`GET /api/catalog/{id}` independently loads selection metadata.
Legacy GET catalog now returns a bounded page (default 200, max 500) and supports
`query`, `group`, `limit`, `cursor`. `GET /api/satellites` remains an unpaged legacy
orbital-metadata endpoint; the UI does not use it for browsing.

## Performance

Indexes cover name, type, epoch, inclination, period, source memberships and purposes;
substring searches can still scan. Tables rebuild on ingestion, not every request.
Identical position requests reuse at most 16 cached entries and 32 MiB of estimated
serialized payloads, not a 32 MiB total Python-memory guarantee. Rebuilds clear the
cache. Propagation timestamps are not rounded for caching.

Run the catalog tests and a reproducible metadata benchmark:

```sh
npm run test:catalog
CATALOG_BENCH_OBJECTS=100000 npm run benchmark:catalog
```

The benchmark uses temporary, synthetic metadata and measures index construction,
a filtered 200-row query, and response size. It does not measure SGP4 throughput or
browser rendering, and does not claim 60 FPS for 100000 objects. Large ingestion/startup
cost and public request-rate controls remain important.

For real bundled-data API timings and desktop/mobile browser measurements, see
[performance](performance.md). Bulk propagation has its own bounded worker queue,
separate from interactive readings, catalog queries and forecasts.
