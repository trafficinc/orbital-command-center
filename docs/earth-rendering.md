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
These are texture-only estimates, not total memory limits: browser image decoding,
framebuffers, driver overhead, and satellite geometry require additional memory.

Pixel ratio is capped at 1 for Low, 2 for Balanced, and 2.5 for High, never above
the device pixel ratio. All imagery uses sRGB texture color space, mipmapped
linear filtering, and anisotropy up to 16 (subject to GPU support). Longitude
wraps; latitude clamps to avoid polar seams. The Earth shader samples Three.js
sRGB textures in linear space and applies output color conversion once.

These maps are static, illustrative global imagery, not live weather or seasonal
imagery. Existing maximum zoom is unchanged. Street-level zoom would require
tiled imagery rather than further enlarging a global map.

## Verification

`npm run test:earth` checks detail policies, load deduplication, GPU limits,
failures, cleanup, and bundled image files. Browser checks cover close-up canvas
pixels, quality changes, desktop/mobile screenshots, and detail-load failures.
Run `npm run test:browser:earth` against the running server for these visual checks.
Inspect `.globe-stage`'s `data-earth-texture-width` to see the active daytime
texture width. Browser checks still require a working local Chromium installation.
