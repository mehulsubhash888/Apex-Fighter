---
name: terrain-pipeline
description: Hydraulic erosion, geometry clipmaps, and texture splatting terrain pipeline.
---

# terrain-pipeline

Implements seeded world terrain using **Hydraulic Erosion**, **Geometry Clipmaps**, and **Texture Splatting**.

## Inputs
- `TerrainChunkMeta` (`shared/TerrainChunkMeta.ts`): `seed`, `revision`, `chunkX`, `chunkZ`, `bounds`, `clipmap`, `erosion`, `splatLayers`, `waterLevelMeters`.
- Camera world position (meters, right-handed Y-up) and active quality tier.

## Outputs
- GPU-resident heightfield / normal / curvature textures (plus `heightfieldHash` for determinism checks).
- Nested clipmap ring vertex/index buffers and morph parameters per `level`.
- Splat weight / material parameters consumed by the terrain PBR + aerial perspective pass.

## Shader & Math Guardrails
- Keep erosion deterministic from `seed` and bounded by `maxLifetimeSteps`, `dropletRadius`, and non-negative sediment capacity; reject or assert against `NaN`/`Inf` heights.
- Snap clipmap rings strictly to `2 * vertexSpacingMeters` increments to stop vertex swimming.
- Morph smoothly between fine and coarse rings across `[morphStartMeters, morphEndMeters]` so there are no LOD pops, cracks, or T-junctions.
- Normalize **Texture Splatting** weights to sum to `1.0` and use triplanar or slope-aware UVs on steep cliffs; compute normals from central differences with clamped border sampling.
- Run erosion in a Web Worker (never block the main render thread).

## Fallback Rules
- If WebGPU compute or high-res float textures are unavailable, bake lower-resolution heightfields on a CPU worker with reduced `iterations` and keep the same `seed` macro silhouette.
- On low quality tiers, halve clipmap ring resolution or reduce max ring count while keeping terrain collision queries aligned with the authoritative base heightmap.

## Verification Checklist
- Same `seed` + `HydraulicErosionParams` yields identical `heightfieldHash`.
- Zero cracks/T-junctions across clipmap boundaries during high-speed camera motion.
- Splat weights sum to `1.0 ± 1e-4` and cliffs avoid UV stretching.
