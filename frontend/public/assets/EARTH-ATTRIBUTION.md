# Earth Imagery

Earth Night Map and Earth Normal Map by Solar System Scope / INOVE.

Source: https://www.solarsystemscope.com/textures/
License: Creative Commons Attribution 4.0 International (CC BY 4.0)
https://creativecommons.org/licenses/by/4.0/

Downloaded 2026-10-12:
- https://www.solarsystemscope.com/textures/download/8k_earth_nightmap.jpg
- https://www.solarsystemscope.com/textures/download/2k_earth_normal_map.tif

earth-night-4k.jpg and earth-night-2k.jpg are resized 4096 x 2048 and 2048 x 1024
derivatives of the original night map, prepared with macOS sips.

Day imagery (`earth-day*.jpg` and `maps/*.jpg`) is now NASA Earth Observatory's
Blue Marble Next Generation, June 2004 composite with topographic shading:
https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography/
Downloaded 2026-12-03. Global source: 21600 x 10800; regional sources A1/B1/C1:
21600 x 21600 each. Pillow crops produce 1350 x 1350 geographic tiles and resized
2K/4K/8K global fallbacks. Regional coverage includes the United States, Canada,
and Europe; rectangular extents also contain neighboring areas. Source URLs,
SHA-256 hashes, imagery date, and preparation UTC are recorded in maps/manifest.json.
These are historical static composites, not current imagery. No endorsement implied.

`maps/*-terrain.json` contains 33 x 33 height grids sampled from Mapzen Terrain
Tiles, zoom 5, retrieved 2026-12-03. Preparation decodes Terrarium RGB into meters,
resamples to geographic grids, and rounds to whole meters. Rendering clamps negative
heights to sea level and feathers tile edges. Terrain is display-only; it is not
WGS84 ellipsoidal observer height and does not model forecast terrain obstruction.
Source: https://registry.opendata.aws/terrain-tiles/
Full contributor attributions and license links: [maps/ATTRIBUTION.txt](maps/ATTRIBUTION.txt).
The upstream multi-source license terms apply to terrain; the CC BY imagery license
applies only to the Solar System Scope assets.

earth-normal-2k.png is the 2048 x 1024 TIFF normal map converted to PNG with
macOS sips, with no resizing. It is sampled as linear normal data, not color.

earth-borders.geojson and earth-coastlines.geojson are original Natural Earth
1:50m GeoJSON datasets, downloaded 2026-12-03 from:
- https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_boundary_lines_land.geojson
- https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_coastline.geojson

earth-countries.json contains country/territory display names, label anchors,
label ranks, and minimum zoom derived from Natural Earth's 1:50m Admin 0 Countries:
https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson
Source URL, download date, and source SHA-256 are included in the file. Geometry
and unrelated attributes are omitted; labels retain the dataset's cartographic names.

Natural Earth vector data is public domain:
https://www.naturalearthdata.com/about/terms-of-use/
The renderer projects the coordinates onto a spherical Earth. Borders are for
visual context, not authoritative territorial or surveying information.

The legacy earth-night.png from Three.js examples is retained but no longer
used by the renderer. Its attribution is https://threejs.org/examples/.
