# Remaining work

- Complete desktop/mobile visual sign-off and review real screenshots using the
  [verification commands](docs/development.md#verification).
- Measure hardware WebGL FPS and memory at 2,000–10,000 objects; retain the 2,000
  default until measurements support changing it.
- Choose a code license before public release; retain [asset attribution](ASSETS.md).
- Add evidence-backed classification coverage and optional name aliases.
- If requested, add an optional assistant UI, streaming, cancellation, conversation
  context, and place resolution using the existing backend orbital functions.
- Define optional brightness/weather plugin interfaces with explicit inputs, units,
  timestamps, sources, and availability; preserve unknown results and core independence.
- Before public hosting, implement the controls in [operations](docs/operations.md#run-without-development-reload).

Deep-space tracking needs a separate ephemeris integration. Collision probability
cannot be established from this tracker's public-element propagation.
