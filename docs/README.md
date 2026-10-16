# Project documentation

Orbital Command Center is a local-first tracker for Earth-orbiting satellites.
React and Three.js render the scene; Python, Skyfield, and SGP4 calculate positions
and forecasts. AI is an optional backend add-on, not a dependency of tracking.

## Start here

| Goal | Guide |
| --- | --- |
| Install and run the app | [Project README](../README.md#quick-start) |
| Explore objects and forecast a pass | [User guide](user-guide.md) |
| Choose local time and handle daylight saving | [Timezones](timezones.md) |
| Improve close-up globe clarity and tune quality | [Earth rendering](earth-rendering.md) |
| Understand the architecture and calculations | [How it works](architecture.md) |
| Add, disable, or publish a data source | [Data sources](data-sources.md) |
| Find new groups and import/upload their starter data | [Group discovery and Weather walkthrough](data-sources.md#where-to-find-satellite-groups) |
| Filter large catalogs by type or purpose | [Catalog filtering](catalog-filtering.md) |
| Tune the globe limit and measure large catalogs | [Performance](performance.md) |
| Call the backend directly | [API reference](api.md) |
| Configure, run offline, or troubleshoot | [Operations](operations.md) |
| Change code and verify it | [Development](development.md) |
| Review verification, limitations, and release gates | [Release readiness](release-readiness.md) |

## Project boundaries

- Public orbital elements are inputs to propagation, not precision observations.
- A sunlight-and-darkness window is potentially visible, not a guaranteed sighting.
- Brightness, weather, terrain, and collision probability are not calculated.
- Deep-space objects such as JWST are outside the Earth-orbiting SGP4 workflow.
- Real-data API and browser benchmark tools are implemented; 10,000-object browser FPS remains unverified here.
- Public hosting needs additional security and operational work.

For future work, see [the roadmap](../PLAN.md). For asset provenance, see
[ASSETS.md](../ASSETS.md). Contributor constraints are in [AGENTS.md](../AGENTS.md).
These guides describe the implementation in the repository, not a proposed
Cesium, Next.js, vector-database, or streamed-chat architecture.
