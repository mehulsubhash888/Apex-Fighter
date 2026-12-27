---
name: wfc-and-interiors
description: Wave Function Collapse bases/layouts and interior mapping shaders.
---

# wfc-and-interiors

Generates seeded military airbases and ground facilities using **Wave Function Collapse** and renders window/bay depth via **Interior Mapping**.

## Inputs
- `WfcSeedManifest` rules (`shared/WfcSeedManifest.ts`): `seed`, `gridWidth`, `gridHeight`, `gridDepth`, `cellSizeMeters`, `worldOriginMeters`, `tileRules`, `maxBacktracks`.
- Terrain surface height query (to flatten pads/runways and seat foundations cleanly).
- Camera position, room atlas texture, and `AtmosphereState.timeOfDayHours`.

## Outputs
- Validated, fully collapsed `WfcSeedManifest` (`solved: true`, populated `modules`, deterministic `manifestHash`).
- Instanced exterior mesh transform buffers grouped by `tileId`.
- Per-instance `InteriorMappingSpec` buffer for parallax window/hangar shaders.

## Shader & Math Guardrails
- Use a deterministic seeded PRNG exclusively (`Math.random` is forbidden in WFC solving).
- Enforce symmetric socket matching on `+X / -X / +Z / -Z` accounting for `rotationStep` (`0..3` quarter-turns around `+Y`).
- Enforce `maxBacktracks` and finite attempt budgets; never infinite-loop on contradictory rule sets.
- **Interior Mapping**: Ray-intersect back, side, floor, and ceiling planes inside normalized room space `[0, 1]^3`; guard axis-aligned ray components with `sign(d) * max(|d|, 1e-5)` so intersections never produce `Inf`/`NaN`.
- Modulate interior emissive illumination from `emissiveWindowRatio` and `timeOfDayHours`.

## Fallback Rules
- If WFC hits `maxBacktracks` on an edge seed, fall back deterministically to a known-valid preset runway/hangar template derived from `seed`, marking `solverAttempts` cleanly without crashing level load.
- On low quality tiers or distant LODs, swap **Interior Mapping** parallax sampling for a single pre-baked window cubemap/atlas texel lookup while keeping building silhouettes identical.

## Verification Checklist
- Identical `seed` + `tileRules` produces identical `modules` and `manifestHash`.
- Zero socket mismatches across adjacent placed cells; zero uncollapsed cells when `solved === true`.
- Interior mapping shows stable depth across steep grazing angles without `NaN` flicker.
