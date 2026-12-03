# User guide

## Catalog and selection

Search by name or NORAD ID; select a row or globe marker. Stars manage a
browser-local watchlist. Locate object moves the camera; dragging the globe
changes the camera without moving the observer.

Filters combine categories with AND and values within a category with OR:

- Source memberships and watchlist.
- Object type: payload, rocket body, debris, Unknown.
- Purpose: communications, navigation, weather, Earth observation, science,
  crewed station, Unknown; an object can have multiple purposes.
- Inclination, period in minutes, and maximum absolute element age in days.

Unknown means evidence is absent or conflicting. Group names do not establish
purpose. Inspector evidence links identify classification sources.
Age filters use simulation time in five-minute UI buckets. Sorting is stable;
previous/next arrows navigate 200-record pages.

| Count | Meaning |
| --- | --- |
| Loaded | Complete active catalog |
| Matching | Objects satisfying filters |
| Displayed | Successfully sampled matching objects with valid time coverage |
| + Selected object | Pinned selection outside the filtered budget |

Distant views group crowded satellite markers into numbered circles. Select a group
to inspect its members or zoom toward it; closer views show individual markers.
Grouping uses screen position, not physical proximity. The selected satellite stays
separate. Disable Group distant satellites in Display settings to show all markers.
Catalog counts still describe sampled satellites rather than the number of badges.

Globe limit ranges from 100 to 10,000, default 2,000. Catalog pages and globe
budget are independent. Reduce the budget or playback speed if sampling cannot
keep up. A higher budget increases propagation and rendering work.

## Clock and timezone

| Control | Effect |
| --- | --- |
| Play / Pause | Advance or stop simulation time |
| Speed | 1x, 10x, 30x, 60x |
| Timeline / date entry | Seek to an instant |
| Replay | Start one hour after the recommended element epoch, at 30x |
| Live | Follow current wall-clock time |

Replay prefers ISS, otherwise the first object. Startup uses the recommended time
when it is over a day from the wall clock. Live does not download fresh elements.
During playback the inspector updates at most once per real second; its sample
UTC can lag the clock. Pause and wait for synchronization to compare exact readings
with the selected marker.

Display settings accepts IANA zones such as `America/New_York`; the browser icon
adopts the browser zone and reset restores UTC. Changing zone preserves the instant,
observer, and forecasts. API requests, JSON exports, and calendar events remain UTC.
Classification dates remain date-only.

Date entry uses the selected zone. Nonexistent spring-forward times are rejected;
repeated fall-back times require Earlier or Later before applying. Cancel makes no
seek. For example, New York `2026-11-01 01:30` maps to `05:30Z` or `06:30Z`.
The day scrubber follows the actual civil day, including 23-, 25-, and fractional-hour
days; offset labels distinguish repeated times. Keep browser timezone data current.

## Forecasts and exports

1. Select an object and open Pass forecast.
2. Choose a preset, enter coordinates, pick the globe, or use browser geolocation.
3. Set observer elevation in meters above the WGS84 ellipsoid, if known.
4. Choose minimum elevation and mode; predict the next 24 hours from simulation time.
5. Click a pass to pause at its best moment; use the sky path slider to inspect it.

All passes uses geometry. Viewing opportunities also requires satellite sunlight
and observer solar altitude at or below the darkness threshold (default -6°;
0°, -12°, -18° available). More negative means darker. A pass can contain several
viewing windows. Re-run prediction after seeking to search from the new time.
Geolocation needs browser permission and a supported secure context; presets and
manual coordinates remain available.

These are potentially visible opportunities. Brightness, weather, terrain, and
naked-eye detectability are unknown. Missing solar data leaves geometric forecasts
available and reports viewing predictions as unavailable. Public elements and
sampled paths do not support collision avoidance or safety-critical navigation.

| Export | Contents |
| --- | --- |
| Telemetry JSON | Exact sample, UTC, revision, provenance, observer geometry |
| Catalog JSON | All matching pages, capped at 100,000 records; revision changes stop export |
| Calendar `.ics` | Full geometric passes or individual viewing windows for the active mode |

## Display settings

| Quality | Close-up imagery | Pixel ratio cap | Approximate texture storage |
| --- | --- | --- | --- |
| Low | 2K day/night | 1 | 21 MiB |
| Balanced | 4K day/night | 2 | 75 MiB |
| High | 8K day, 4K night | 2.5 | 235 MiB |

All modes start at 2K. Detail loads within 2.8 Earth radii and respects GPU texture
limits. Failed detail falls back to lower resolution; reload to retry. One detail
pair is retained; lowering quality releases incompatible detail. Terrain shading
adds roughly 11 MiB for the normal map and is omitted in Low. Estimates include texture mipmaps,
excluding browser decoding, framebuffers, geometry, and driver memory.

Night ground clarity defaults to 50% and requires day/night lighting. It adjusts
surface presentation without changing sunlight calculations, city lights, or forecasts.
Terrain shading enables local elevation geometry where available; elsewhere the
normal map supplies visual relief. Neither models forecast terrain obstructions.
Country borders, Country names, Coastlines, and City names have independent toggles
in Display settings. Names adapt to zoom, hide behind Earth, and avoid each other
and the controls. Country names use spaced text with a halo; city names are smaller.
Borders fade at globe scale and gain emphasis when zoomed in. Map contrast (default 50%) adjusts land/water contrast and color;
0% restores the source colors. Settings persist locally. Saved combined geography
settings retain their borders, coasts, and cities. Geographic layers use bundled
Natural Earth data; missing files leave tracking and other layers available. Imagery
is static; [attribution](../ASSETS.md) must be retained.

Offline map detail is enabled by default in Balanced/High. Global tiles offer roughly
2 km imagery; close-up tiles cover the United States, Canada, and Europe at roughly
500 m. Use Display settings > View map region to fly there without moving the observer.
Zoom can approach 1.06 Earth radii. These June 2004 composites show landscape features,
not streets or individual buildings.

The bundled map pack occupies about 101 MB. Only nearby tiles load: up to eight in
Balanced or twelve in High, plus two in-flight images (about 74/111 MiB of additional
GPU textures). Lowering quality or disabling detail releases them. Missing tiles use
the global fallback; missing elevation keeps imagery available. All files are served
locally without keys or runtime internet. Reload retries failed files.

Regional terrain grids use Mapzen zoom-5 elevation data at true scale, with roughly
kilometer-scale source spacing and coarser display meshes. Heights have source-dependent
vertical datums, are clamped at sea level for display, and feather at tile boundaries.
They never replace WGS84 observer height or change sunlight/visibility predictions.

Optional cyan footprint and amber observer-horizon rings use a spherical Earth,
radius 6378.137 km. The footprint satisfies `cos(angular radius) = R/r`; the horizon
intersects the observer tangent plane with the selected satellite's radius shell.
They omit flattening, refraction, terrain, brightness, and weather and do not establish
sensor/radio coverage. Forecasts use the backend WGS84 calculations.

Past track segments are dimmed; arrows show increasing sample time. Shadow segments
have separate colors. Scroll zoom follows the cursor; dragging slows as you zoom
closer. Gestures cancel automatic camera moves.
Mobile catalog and inspector panels collapse behind their controls.

Watchlist, observer, filters, timezone, and display settings persist in browser local
storage; search text does not. Data refresh behavior and recovery controls are in
[operations](operations.md); source maintenance is in [data sources](data-sources.md).
