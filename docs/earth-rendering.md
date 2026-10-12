# Earth Rendering

The globe uses bundled Solar System Scope / INOVE day and night imagery under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the
[source collection](https://www.solarsystemscope.com/textures/) and
[asset attribution](../frontend/public/assets/EARTH-ATTRIBUTION.md).
No runtime external imagery service or API key is needed.

## Quality and Loading

All modes start with aligned 2048 x 1024 day/night textures. At camera distances
of 2.8 Earth radii or less, Balanced requests 4096 x 2048 daytime imagery; High
requests 8192 x 4096 daytime and 4096 x 2048 nighttime imagery. Low stays at 2K.
GPU maximum texture size caps the detail tier. High falls back to 4K on devices
limited to 4096, and all modes keep 2K when the limit is below 4096.

Only one detail pair is retained. Zooming out keeps it for reuse. Lowering quality
releases incompatible detail immediately. Upgrades release the previous pair
before loading another, so detail textures cannot accumulate. Base textures stay
available during downloads. In-flight requests are not canceled, but stale or
unmounted results are disposed and never applied. A failed pair is discarded;
failed 8K loading can fall back to 4K, then to base imagery, without repeated
requests every frame. Retry failed detail by reloading the page.

Estimated RGBA GPU texture storage including mipmaps is about 21 MiB for base
imagery, 75 MiB including Balanced detail, and 235 MiB including High detail.
Enabled terrain shading adds about 11 MiB for its 2K normal map, bringing High's
texture estimate to about 246 MiB. Disabling terrain shading or selecting Low
releases the normal map; late loads are discarded if the option was disabled.
These are texture-only estimates, not total memory limits: browser image decoding,
framebuffers, driver overhead, and satellite geometry require additional memory.

Pixel ratio is capped at 1 for Low, 2 for Balanced, and 2.5 for High, never above
the device pixel ratio. Day/night imagery uses sRGB texture color space, mipmapped
linear filtering, and anisotropy up to 16 (subject to GPU support). Longitude
wraps; latitude clamps to avoid polar seams. The Earth shader samples Three.js
sRGB textures in linear space and applies output color conversion once.

These maps are static, illustrative global imagery, not live weather or seasonal
imagery. Existing maximum zoom is unchanged. Street-level zoom would require
tiled imagery rather than further enlarging a global map.

## Visual Controls

Display settings includes Terrain shading (on by default except in Low quality),
Borders, coastlines & cities (off by default), and Geometric footprint & horizon
(off by default). Choices persist with existing rendering preferences. Terrain
shading changes surface lighting using a linear-space normal map; it does not
displace the mesh or model terrain obstruction. Its visible effect requires
day/night lighting. Night lighting keeps subdued surface context and more defined
city lights, with a gradual terminator rather than changing the orbital model.

Night ground clarity is a 0-100% slider in Display settings with a 50% default and
a reset icon. It persists in `orbital-preferences`; older preferences without the
field also use 50%. Invalid values fall back to default; finite values are clamped.
The control is disabled when day/night lighting is off.

Night ground uses the same progressively loaded 2K/4K/8K daytime surface texture,
not the city-light map. A linear-space tonal curve lifts dark surface patterns
without spatial blur or an added gray veil; black texels remain black. A subtle
normal-map inspection light gives terrain contrast on the night side, independent
of solar illumination. Terrain shading must be enabled for this contribution and
is omitted in Low quality; ground tonal adjustment still works in all qualities.
There are no additional textures, downloads, or geometry changes.

The ground enhancement applies fully below a surface-normal solar dot product of
-0.45, blends smoothly out by -0.15, and is absent throughout the existing
terminator transition (-0.12 to 0.2). Daytime shading and the city-light multiplier
of 1.8 are unchanged. Even 0% is a stylized dark view, not calibrated radiance;
higher values are an inspection aid. None of these settings changes satellite
sunlight, observer darkness, forecasts, or the calculated solar direction.

The geographic layer loads bundled public-domain Natural Earth 1:110m borders
and coastlines only when enabled. It is contextual, not authoritative surveying
or territorial data. Twelve curated city locations provide sparse labels only
at close zoom; at most six labels appear, with Earth occlusion, viewport bounds,
and collision checks against each other and the selected-object label. Missing
optional geographic or normal-map assets do not block the base Earth or tracking.

Background marker size depends on zoom and displayed population, with restrained
opacity for dense catalogs. No satellites are removed by visual decluttering.
The selected marker, its halo, and observer marker maintain approximate constant
screen size. The selected label is clamped inside the canvas and hidden when
Earth blocks the line of sight.

The selected Earth-fixed track is split at simulation time: past segments are
dimmed, future segments brighter, and up to six instanced arrowheads indicate
increasing timestamps along the sampled path (not an inertial velocity vector).
Shadow segments retain a separate color. Tracks must match the selected ID,
orbital revision, and covered time window; stale tracks are hidden. Geometry
buffers are reused or disposed before replacement. Playback updates the split
at most once per simulation second; paused seeks update immediately.

Cursor-oriented wheel zoom uses Three.js OrbitControls with a bounded target and
a minimum geocentric camera radius. Locate/reset transitions return toward a
centered target, and pointer/wheel gestures cancel automatic movement.

## Coverage Assumptions

The cyan footprint is the selected satellite's zero-elevation line-of-sight
boundary on a spherical Earth with radius 6378.137 km. For a satellite at radius
r, the ground boundary satisfies cos(angular radius) = R/r. It is raised slightly
above the surface solely to avoid z-fighting. This is not a sensor footprint,
radio coverage guarantee, or potentially-visible region.

The amber observer horizon is the zero-elevation tangent plane intersected with
the shell at the selected satellite's current geocentric radius. Observer height
is added to the spherical radius; the ring shows where objects at that radius
meet that geometric horizon. It is not another ground footprint. Both overlays
use the current rendered satellite position, remain optional, and disappear when
that position is unavailable. Invalid rings are omitted. Coverage is spherical
and does not include WGS84 flattening, refraction, terrain, brightness, or weather.
The backend's WGS84/Skyfield pass calculations and UTC contracts are unchanged.

## Verification

`npm run test:earth` checks detail policies, load deduplication, GPU limits,
failures, cleanup, and bundled image files. Browser checks cover close-up canvas
pixels, quality changes, desktop/mobile screenshots, and detail-load failures.
Run `npm run test:browser:earth` against the running server for these visual checks.
Inspect `.globe-stage`'s `data-earth-texture-width` to see the active daytime
texture width. Browser checks still require a working local Chromium installation.
`npm run test:visuals` checks marker bounds, sphere occlusion, footprint tangency,
horizon geometry, past/future continuity, arrow direction, buffer reuse, and the
actual bundled geographic datasets, including dateline and polar cases.
`npm run test:night-ground` checks defaults, safe parameter bounds, tonal behavior,
independent city lights, twilight invariants, and slider rendering. Its numerical
checks are shader references, not GPU validation. The Earth browser suite uses
mocked solar directions only in QA to compare identical night/day views, surface
pixel contrast, saved settings, and reset/disabled controls on desktop and mobile.
