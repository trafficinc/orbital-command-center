# Contributing

Start with [development](docs/development.md) and [architecture](docs/architecture.md).
Follow [AGENTS.md](AGENTS.md): tracking must remain usable without AI credentials,
and uncertain observing conditions must remain unknown.

For source changes, read [data-source maintenance](docs/data-sources.md). Keep tests
isolated from production records and respect provider cooldowns. Verify desktop/mobile
behavior for UI changes and update the user guide.

Describe the change, tests, and verification gaps. Do not claim orbital accuracy,
sighting certainty or rendering performance that has not been established. Keep
secrets, caches, generated builds and test artifacts out of commits.
