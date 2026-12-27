---
name: mp-shards
description: Solo offline fallback, sharding, and multiplayer state sync.
---

# mp-shards

Delivers **Solo Offline + Large-Scale Multiplayer** through one shared fixed-dt simulation loop, deterministic contracts, and spatial sharding.

## Inputs
- `StateSnapshot` (`shared/StateSnapshot.ts`), `TerrainChunkMeta` (`shared/TerrainChunkMeta.ts`), and `WfcSeedManifest` (`shared/WfcSeedManifest.ts`).
- Local input frame stream (sequence-numbered) and optional network transport adapter.
- Mode flag (`'solo-offline' | 'multiplayer-shard'`).

## Outputs
- Authoritative or locally stepped `StateSnapshot` stream at snapshot cadence (default 20–30 Hz network; 60 Hz internal simulation).
- Reconciled local player state plus interpolated remote entity transforms.
- Shard boundary handoff metadata (`shardId`, `terrainRevision`, `wfcRevision`) guaranteeing world consistency across clients.

## Shader & Math Guardrails
- Keep simulation strictly fixed-dt (`fixedDtSec`) with clamped accumulator steps so frame-rate drops never cause physics tunneling or spiral-of-death.
- Validate `schemaVersion`, `terrainRevision`, and `wfcRevision` on snapshot ingest; drop or reject mismatched packets safely.
- Interpolate remote positions linearly (or Hermite with velocity) and remote attitudes with shortest-arc **Quaternion Rotation** SLERP.
- Smooth prediction errors exponentially rather than snapping unless error exceeds a hard teleport threshold.
- Keep world coordinates aligned via shared seed/origin contracts so sharded clients agree on terrain heights and WFC base geometry.

## Fallback Rules
- When no shard server is configured, unreachable, or disconnected, run cleanly in `solo-offline` mode with zero broken UI or blocking network retries.
- On packet loss or jitter, extrapolate briefly from last known velocity up to a bounded horizon, then hold safely until fresh snapshots arrive.
- Re-sync missing or stale chunks by requesting the authoritative `seed` and `revision` rather than streaming raw heightmaps over the game tick channel.

## Verification Checklist
- `solo-offline` boots and completes a full flight loop with zero network requests.
- Snapshot encode/decode round-trip preserves `schemaVersion`, unit quaternion norm, and entity IDs without heap churn.
- Prediction + reconciliation converges smoothly under simulated RTT/jitter.
