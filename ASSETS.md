# Data and assets

| Artifact | Source | Notes |
| --- | --- | --- |
| `docs/assets/readme-banner.png` | [NASA / Apollo 17 Blue Marble](https://science.nasa.gov/svs/the-blue-marble-from-apollo-17-101/) | NASA photograph, December 7, 1972; title and banner composition added with the built-in image editor; [prompt](docs/assets/readme-banner.prompt.txt) |
| `docs/assets/application-demo.gif` | Local browser recording of Orbital Command Center | Actual playback, globe navigation, regional imagery, and pass forecasts using bundled data; underlying asset credits are listed below |
| `backend/data/stations.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json | Real OMM GP records; acquisition time in manifest.json |
| `backend/data/visual.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=json | Real bright-object GP records |
| `backend/data/gps.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=gps-ops&FORMAT=json | Real operational GPS GP records |
| `backend/data/weather.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=weather&FORMAT=json | Weather GP starter records |
| `backend/data/galileo.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=galileo&FORMAT=json | Galileo GP starter records |
| `backend/data/science.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=science&FORMAT=json | Science GP starter records |
| `backend/data/starlink.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=json | Real Starlink GP records; acquisition time in manifest.json |
| `backend/data/oneweb.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=oneweb&FORMAT=json | Real OneWeb GP records; acquisition time in manifest.json |
| `backend/data/demo.tle` | https://rhodesmill.org/skyfield/earth-satellites.html | Historical ISS reference fixture, January 2014 |
| `frontend/public/assets/earth-day*.jpg`, `assets/maps/*.jpg` | https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography/ | NASA Blue Marble June 2004; resized fallbacks and geographic tiles |
| `frontend/public/assets/maps/*-terrain.json` | https://registry.opendata.aws/terrain-tiles/ | Mapzen terrain sampled to display grids; [contributors and terms](frontend/public/assets/maps/ATTRIBUTION.txt) |
| `frontend/public/assets/earth-night-*.jpg` | https://www.solarsystemscope.com/textures/ | Solar System Scope / INOVE Earth Night Map, CC BY 4.0; resized 4K/2K derivatives |
| `frontend/public/assets/earth-normal-2k.png` | https://www.solarsystemscope.com/textures/download/2k_earth_normal_map.tif | Solar System Scope / INOVE, CC BY 4.0; TIFF converted to PNG |
| `frontend/public/assets/earth-borders.geojson`, `earth-coastlines.geojson`, `earth-countries.json` | https://github.com/nvkelso/natural-earth-vector/tree/master/geojson | Natural Earth 1:50m boundaries/coastlines and derived country-label anchors, public domain |
| `frontend/public/assets/earth-night.png` | https://threejs.org/examples/textures/planets/earth_lights_2048.png | Legacy Three.js examples asset, no longer rendered |
| `backend/data/de421.bsp` | https://ssd.jpl.nasa.gov/ftp/eph/planets/bsp/de421.bsp | NASA JPL DE421 ephemeris; solar lighting direction |

Retain these attributions with redistributed assets. CelesTrak's update policy
is https://celestrak.org/usage-policy.php. Snapshot data is not a substitute for
current elements; acquisition time and element epoch are separate fields.

Solar System Scope night imagery and normal map are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
See [full attribution and modifications](frontend/public/assets/EARTH-ATTRIBUTION.md)
and [rendering policies](docs/user-guide.md#display-settings).

The frontend uses Three.js (MIT), React (MIT), and Lucide icons (ISC).
Skyfield and SGP4 supply orbital calculations; their installed packages contain
their respective licensing information. Tracking imagery uses the source datasets above. The README banner uses AI-assisted typography and composition over the NASA photograph.
