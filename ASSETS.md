# Data and assets

| Artifact | Source | Notes |
| --- | --- | --- |
| `backend/data/stations.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json | Real OMM GP records; acquisition time in manifest.json |
| `backend/data/visual.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=visual&FORMAT=json | Real bright-object GP records |
| `backend/data/gps.json` | https://celestrak.org/NORAD/elements/gp.php?GROUP=gps-ops&FORMAT=json | Real operational GPS GP records |
| `backend/data/demo.tle` | https://rhodesmill.org/skyfield/earth-satellites.html | Historical ISS reference fixture, January 2014 |
| `frontend/public/assets/earth-day.jpg` | https://threejs.org/examples/textures/planets/earth_atmos_2048.jpg | Earth imagery from Three.js examples |
| `frontend/public/assets/earth-night.png` | https://threejs.org/examples/textures/planets/earth_lights_2048.png | Earth night imagery from Three.js examples |
| `backend/data/de421.bsp` | https://ssd.jpl.nasa.gov/ftp/eph/planets/bsp/de421.bsp | NASA JPL DE421 ephemeris; solar lighting direction |

Retain these attributions with redistributed assets. CelesTrak's update policy
is https://celestrak.org/usage-policy.php. Snapshot data is not a substitute for
current elements; acquisition time and element epoch are separate fields.

The frontend uses Three.js (MIT), React (MIT), and Lucide icons (ISC).
Skyfield and SGP4 supply orbital calculations; their installed packages contain
their respective licensing information. No AI-generated imagery is used.
