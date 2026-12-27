---
trigger: always_on
---
# 03 — Netcode, Architecture, and Performance

## Solo Offline + Large-Scale Multiplayer
- Run the exact same fixed-dt simulation core in both `solo-offline` and `multiplayer-shard` modes.
- **Solo Offline + Large-Scale Multiplayer** parity:
  - `solo-offline` must boot and play completely locally with zero server, socket, or internet dependency.
  - `multiplayer-shard` runs authoritative shard servers partitioned spatially by region/altitude, exchanging versioned `StateSnapshot` packets over a transport-agnostic adapter.
- Use client-side prediction with input sequence numbers (`lastProcessedInputSeq`), bounded reconciliation smoothing, and timestamped interpolation buffers (using **Quaternion Rotation** SLERP for remote jets).
- Quantize positions, velocities, and smallest-three quaternions for delta snapshots; apply interest management so each client only receives nearby/relevant entities.

## Shared Contracts & Versioning
- Keep `shared/StateSnapshot.ts`, `shared/TerrainChunkMeta.ts`, and `shared/WfcSeedManifest.ts` as the single source of truth across client, workers, and shard servers.
- Every contract carries `schemaVersion`, deterministic `seed`, and `id`; bump `schemaVersion` on breaking field changes and keep strict TS checks green (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).

## Performance & Memory Budgets
- Target 60 FPS on modern desktop GPUs with a fixed simulation step (60 Hz default; 20–30 Hz network snapshot rate).
- Zero per-frame heap allocations inside hot physics, snapshot-decode, and render loops; use preallocated typed arrays and ring buffers.
- Offload CPU-heavy **Hydraulic Erosion** and **Wave Function Collapse** solving to Web Workers (or deterministic cached build steps) keyed by `seed` + `revision`.
- Amortize **Geometry Clipmaps** GPU uploads and **Image-Based Lighting** cubemap updates across frames; instance repeated WFC structures and use **Interior Mapping** shaders instead of interior draw calls.
- Cap ribbon/particle budgets for **Wingtip Vortices**, **Shock Diamonds**, and **Vapor Cone** with fixed-size GPU/CPU pools.
- Scale **Texture Splatting**, **Rayleigh Scattering**, and **Crepuscular Rays** sample counts via quality tiers without dropping gameplay clarity or readability.

## Fallbacks & Verification
- Probe WebGPU limits/features at startup; fall back cleanly across quality tiers (and degrade optional post-FX/sample counts) before failing hard.
- Verify pure simulation, quaternion math, erosion determinism, WFC solvability, and snapshot round-trips with Vitest.
- Verify browser boot, WebGPU/fallback initialization, and frame health with Playwright smoke tests once a browser binary is approved and installed.
