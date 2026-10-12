# Earth Imagery

Earth Day Map, Earth Night Map, and Earth Normal Map by Solar System Scope / INOVE.

Source: https://www.solarsystemscope.com/textures/
License: Creative Commons Attribution 4.0 International (CC BY 4.0)
https://creativecommons.org/licenses/by/4.0/

Downloaded 2026-10-12:
- https://www.solarsystemscope.com/textures/download/8k_earth_daymap.jpg
- https://www.solarsystemscope.com/textures/download/8k_earth_nightmap.jpg
- https://www.solarsystemscope.com/textures/download/2k_earth_normal_map.tif

earth-day-8k.jpg is the original 8192 x 4096 day map.
earth-day-4k.jpg and earth-day.jpg are resized 4096 x 2048 and 2048 x 1024
derivatives. earth-night-4k.jpg and earth-night-2k.jpg are resized 4096 x 2048
and 2048 x 1024 derivatives of the original night map. Resizing/re-encoding
was performed with macOS sips. No endorsement is implied.

earth-normal-2k.png is the 2048 x 1024 TIFF normal map converted to PNG with
macOS sips, with no resizing. It is sampled as linear normal data, not color.

earth-borders.geojson and earth-coastlines.geojson are original Natural Earth
1:110m GeoJSON datasets, downloaded 2026-10-12 from:
- https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_boundary_lines_land.geojson
- https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_coastline.geojson

Natural Earth vector data is public domain:
https://www.naturalearthdata.com/about/terms-of-use/
The renderer projects the coordinates onto a spherical Earth. Borders are for
visual context, not authoritative territorial or surveying information.

The legacy earth-night.png from Three.js examples is retained but no longer
used by the renderer. Its attribution is https://threejs.org/examples/.
