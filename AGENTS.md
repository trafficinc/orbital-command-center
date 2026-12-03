# Orbital Command Center

- Keep tracking, propagation, pass prediction, and the UI usable without AI or third-party service credentials. The assistant is an optional add-on.
- Use Skyfield/SGP4 and the bundled solar ephemeris for orbital and illumination calculations. Preserve UTC, coordinate-frame, source, and element-age metadata.
- Describe sunlight-and-darkness forecasts as potentially visible viewing opportunities. They do not establish naked-eye brightness or account for weather or terrain.
- Brightness estimates and weather integration can later be added via optional plugins into this system. Keep those plugins separate from the core orbital engine, with explicit inputs, units, timestamps, sources, and availability states.
- Missing, disabled, or failing brightness/weather plugins must not block tracking or geometric/illumination forecasts. Unavailable estimates must remain unknown rather than be treated as favorable observing conditions.
- Verify changes with the relevant backend tests, TypeScript checks, production build, and browser checks when browser execution is available.

## Documentation

- Prefer executable commands, code examples, and compact reference tables.
- Document each fact once. Update existing docs before creating new files.
- Explain non-obvious constraints; omit implementation recaps, repeated caveats,
  and historical test results.
- Keep the README focused on setup and first use. Put detailed contracts and
  maintenance instructions in the relevant existing guide.
