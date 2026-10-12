# User guide

[Documentation index](README.md)

## Find and inspect an object

Search the catalog by name or NORAD ID. Select a row or a visible satellite on the
globe. Group filters and the watchlist narrow the displayed catalog; they do not
download additional sources. The catalog table offers a JSON export of its filtered
records. Stars in the catalog manage a browser-local watchlist.

Open Filters to select multiple sources, object types and purposes, or numeric orbital
ranges and freshness. Unknown is an explicit category; most starter objects are still
unclassified. Categories combine with AND, choices within one category with OR.
Sorting and previous/next arrows browse bounded pages. See [catalog filtering](catalog-filtering.md).

The globe's object budget is in Display settings. Matching and displayed counts are
separate; catalog pages do not limit the globe. Excluded selections stay pinned and
inspectable. Classification source links and dates are in the inspector.

The inspector reports latitude, longitude, altitude, inertial speed, element epoch,
and observer geometry. Use **Locate object** to move the camera toward the selection.
Dragging the globe changes the camera, not the observer's coordinates. Display
settings control the grid, day/night lighting, selected track, and rendering quality.
Balanced loads 4K Earth detail when zoomed in; High can load 8K on supported GPUs.
Low keeps lightweight 2K imagery. See [Earth rendering](earth-rendering.md) for
loading, fallback, and memory details.
Display settings also includes terrain shading, optional borders/coastlines/city
labels, and optional geometric footprint/horizon rings. The coverage rings are
spherical zero-elevation illustrations, not sensor coverage or visible-pass
predictions. Selected orbits distinguish dimmed past segments from brighter
future segments, with direction arrows. Scroll zoom follows the cursor; dragging
or scrolling interrupts automatic locate/reset movement.

For clearer night-side ground, increase **Display settings > Night ground clarity**.
The default is 50%; the reset icon restores it. Enable day/night lighting to use
the control. Terrain shading adds subtle night-side relief in Balanced and High
quality. This adjusts surface presentation, not city lights or observing forecasts.
On narrower screens, use the catalog button and selected-object summary to open the
collapsible panels.

## Understand the clock

| Control | Effect |
| --- | --- |
| Play / Pause | Start or stop simulation time |
| Playback speed | Advance at 1x, 10x, 30x, or 60x |
| Timeline / date inputs | Seek to a UTC instant |
| Replay | Move near the catalog's recommended epoch and run at 30x |
| Live | Follow the current wall-clock UTC |

Replay prefers the ISS epoch when present, otherwise the first catalog object, and
starts one hour after that epoch. If the recommended time is over a day away from
the wall clock, initial startup chooses that historical time automatically.

**Live does not mean fresh orbital elements.** Use Data & credits to check acquisition
dates and the inspector to check element age. Long-range playback of old elements
can be inaccurate or fail to propagate.

During playback, the globe moves between samples while the inspector updates at
most once per real second. The inspector's exact-sample UTC may therefore differ
from simulation UTC. Pause and wait for synchronization to compare the selected
marker with exact readings. At that point they share one sample.

## Forecast over a location

1. Select an object and open **Pass forecast**.
2. Choose a preset, enter coordinates, pick a point on the globe, or use geolocation.
3. Set observer elevation if known. It is WGS84 ellipsoidal height in meters; a
   conventional altitude above sea level is not the same quantity.
4. Choose the minimum satellite elevation and forecast mode. The UI searches the
   next 24 hours from the simulation clock when requesting a prediction.
5. Inspect results and the observer sky chart. Click a pass to pause at its best moment.

Geolocation depends on browser permissions and a browser-supported secure context.
Manual coordinates and presets work without it. Camera position does not determine
observer location.

**All passes** reports geometric opportunities above the elevation threshold.
**Viewing opportunities** additionally requires satellite sunlight and observer
darkness. The default solar threshold is -6 degrees; the controls also offer 0,
-12, and -18 degrees. A more negative threshold requires a darker sky.

A pass can have several viewing windows when sunlight or darkness changes during
the pass. The sky path slider inspects sampled directions through the selected
interval. Forecast calculations are based on the simulation clock, not necessarily
the current date. Use the prediction control again after seeking when you want a
new search window.

No viewing windows can mean the object is in Earth's shadow, the observer is in
daylight, or no pass meets the elevation threshold. Try All passes to separate
geometry from illumination. Missing solar data is reported as unavailable, not as
favorable viewing conditions.

## Exports

- **Satellite telemetry:** JSON containing the exact reading, its timestamp and
  revision, orbital metadata, and observer geometry. `interpolated` is false.
- **Catalog:** JSON for the currently filtered catalog table.
- **Calendar:** `.ics` events for the active forecast mode. Geometric mode exports
  full passes; viewing mode exports individual usable windows with their limitations.

Calculations and exports use UTC. Display settings lets you choose a presentation
timezone, default UTC. Date entry and the day scrubber then follow that zone without
changing existing instants. See [timezones](timezones.md) for repeated/nonexistent
local times. Calendar applications may display UTC events in their own timezone.

## Data controls and persistence

**Refresh catalog** requests eligible upstream updates, subject to cooldown. It
updates the running catalog and cache, not the files shipped in the repository.
**Update bundled data** is a separate local maintainer action, visible only when
explicitly enabled. See [data-source maintenance](data-sources.md#publish-a-new-bundle).

Watchlist, observer settings, and display preferences persist in browser local
storage. They are not user accounts, shared server settings, or cloud-synchronized
data. Backend source configuration and cache persistence are independent of them.

## Read results cautiously

The globe is a visualization, tracks and sky paths are sampled, and public elements
have age-dependent uncertainty. Potential visibility does not establish brightness,
weather, terrain clearance, or naked-eye detectability. Do not use this tool for
collision avoidance or safety-critical navigation. AI is not needed for any of the
workflows described here.
