# Apex-Fighter — Architecture

Original browser-playable 3D air combat game with fast arcade-sim sorties, dogfights, naval/ground strikes, Hangar progression, daily rewards, interactive onboarding, solo offline + AI waves, and sharded multiplayer behind a clean transport adapter. Built with 100% original procedural assets and zero runtime npm dependencies, targeting **Standalone**, **Poki**, and **CrazyGames**.

## 1. Core Boundaries & Isolation
- **`shared/` (Single Source of Truth):** Strictly typed versioned contracts — `StateSnapshot.ts`, `TerrainChunkMeta.ts`, `WfcSeedManifest.ts`, `MetaContracts.ts`, and `QualityTier.ts` (`'portal-fast' | 'standard' | 'cinema'`).
- **`src/sim/` (Deterministic Fixed-dt Core):** Pure right-handed Y-up SI simulation (`FIXED_DT_SEC = 1/60`, unit-quaternion 6-DOF integration, no Euler attitude storage, zero SDK/DOM imports). Includes ISA aerodynamics, Oswald induced drag, stall, G-load/blackout, GPWS warnings, fuel burn, 5 crash/collision fail states, and pure `AfterburnerControlState` helpers (`F` key toggle decoupled from auto-accel).
- **`src/meta/` (Progression & Economy):** Resilient storage (`try/catch` + in-memory Map fallback), Hangar unlock/upgrade controller with stat delta bars, deterministic sortie scoring & payout clamping (no raw currency injection API), UTC daily streak rewards, and 5-step newcomer onboarding tutorial.
- **`src/net/` (Transport-Agnostic Sharding):** Binary `APX2` codec with smallest-three quaternion quantization, `SpatialShardServer` (3D cell sharding + AOI filtering), `PredictionClient` (prediction + reconciliation + SLERP interpolation), `SoloOfflineTransport`, `LoopbackShardTransport`, and `WebSocketShardTransport`.
- **`src/platform/` (Isolated Portal SDK Boundary):** `PlatformAdapter` interface with `standalone`, `poki` (SDK v2), and `crazygames` (SDK v3) adapters. Handles `loadingStart`/`loadingFinished`, idempotent `gameplayStart`/`gameplayStop`, `happyTime`, ad-break pause/mute/restore (`onAdStart`/`onAdEnd`), CrazyGames `environment`, conservative interstitial cooldown (`90 s`, never before first sortie ends), and `createSafeStorage`. Zero custom fullscreen buttons; zero portal SDK requests in default standalone builds.
- **`src/audio/` (Procedural Web Audio):** Zero-asset turbine/afterburner/SFX synthesizer with separate user `muted` and temporary `setSystemMuted()` (silences audio & cancels `speechSynthesis` during ads or hidden tabs without overwriting the user's mute toggle).
- **`src/render/` (WebGPU Primary + First-Class WebGL2 Fallback):**
  - `createRenderer.ts` tries **WebGPU → WebGL2 → Canvas2D HUD fallback**.
  - Shared `renderTypes.ts`, `sceneData.ts` (`SharedCameraRig`, building/forest/boulder/cloud/fleet packers), `mat4.ts` (`'webgpu'` `[0, 1]` and `'webgl'` `[-1, 1]` clip-Z), cached 512px procedural textures (`textures.ts`), and validated baked-pack loader (`bakedPackLoader.ts`).
  - WebGPU backend (`renderer.ts`): tier-sized shadow maps (`0` skips pass on `'portal-fast'`, `1024` on `'standard'`, `2048` on `'cinema'`), clipmaps, triplanar terrain/ocean splatting, Rayleigh/Mie sky, prefiltered IBL, depth-masked crepuscular rays, HDR bloom, WFC + ship-bridge Interior Mapping, Phase 1 aircraft, continuous Phase 1.1 exhaust flame, vapor cone, wingtip vortices, and `device.lost` recovery fallback to WebGL2.
  - WebGL2 backend (`webgl2Renderer.ts` + `shaders/gl/*.glsl`): GLSL ES 3.00 parity for sky, clipmap terrain/ocean (manual bilinear `texelFetch` on `RGBA32F`), buildings + naval fleet (Interior Mapping), wakes, rotating radars, trees, boulders, clouds, gates, particles, Phase 1 aircraft, continuous Phase 1.1 flame, vapor cone, wingtip vortices, and optional `EXT_color_buffer_float` HDR bloom/crepuscular composite (cleanly degrading to inline ACES LDR when absent or on `'portal-fast'`).
- **`src/workers/` & `public/packs/` (Offline-Baked Data + Worker Fallback):** Reproducible `scripts/bake-packs.mjs` bakes deterministic `256×256` Float32 heightfields (`terrain-ocean.bin`, `terrain-canyon.bin`), 5-mip IBL radiance packs, and `64×64` BRDF LUT (`~636 kB` raw in `public/packs/`), validated by `schemaVersion`, `seed`, `revision`, `size`, and `heightfieldHash`. Missing, corrupt, or custom-seed data falls back seamlessly to `WorldBakeClient` Web Worker (or sync fallback).

## 2. QualityTier Matrix (`shared/QualityTier.ts`)
| Tier | Target | Shadow Map (WebGPU) | Crepuscular Rays | Bloom | Clipmap Rings | Forest Cap | Max DPR |
|---|---|---:|---:|:---:|---:|---:|---:|
| `'portal-fast'` | Mobile / Chromebook / low-tier | `0` (pass skipped) | `0` steps | Off | 3 | 800 | `1.5` |
| `'standard'` | Balanced desktop / Poki / CrazyGames | `1024px` | `10` steps | On | 4 | 2,600 | `2.0` |
| `'cinema'` | High-end desktop standalone | `2048px` | `18` steps | On | 4 | 5,200 | `2.0` |

## 3. Portal Build Modes & Packaging
- `npm run build` → `dist/` (default standalone; zero external SDK requests).
- `npm run build:poki` → `dist-poki/` (injects `https://game-cdn.poki.com/scripts/v2/poki-sdk.js`).
- `npm run build:crazygames` → `dist-crazygames/` (injects `https://sdk.crazygames.com/crazygames-sdk-v3.js`).
- `npm run bake:packs` → regenerates `public/packs/`.
- `npm run package:portals` → builds & zips `apex-fighter-standalone.zip`, `apex-fighter-poki.zip`, and `apex-fighter-crazygames.zip` with `base: './'`, POSIX `/` entry paths, `index.html` at root, and compliance assertions.

## 4. Phase Status
1. **Phase 1 — Foundation, Contracts & Aircraft Overhaul (Complete):** Rules, skills, `shared/` contracts, `src/platform/` boundary, Phase 1 sculpted aircraft models/materials (`bf0d087`), Phase 1.1 continuous amber-orange/blue exhaust flame (`acbc8f1`).
2. **Phase 2 — Core Flight, Combat, Meta & WebGPU World (Complete):** Quaternion 6-DOF with stall/G-load/crashes, naval fleet & canyon sorties, WFC airbase with Interior Mapping, Hangar/economy/daily/tutorial (`src/meta/`), procedural audio, earlier `phase3-net-shards` and `phase4-gameplay` unit suites.
3. **Phase 3 — WebGL2 Fallback, Baked Packs & Live Portal SDKs (Complete Locally):** F-key afterburner fix, shared render foundation + texture cache + tier-sized WebGPU shadow maps, full WebGL2 3D fallback (`GLSL ES 3.00`), offline-baked erosion/IBL/BRDF packs with hash validation, hardened Poki v2 / CrazyGames v3 adapters & build modes, packaging script, and mock/E2E smoke modes. (Live portal QA upload requires user account/review.)
4. **Phase 4 — Live Multiplayer Relay (Optional Future):** External WebSocket shard relay speaking `APX2` for internet-wide matchmaking.
