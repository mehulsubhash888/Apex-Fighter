# Project Contrail / APEX-HTML5 — Architecture Plan

Original browser-playable fighter jet game inspired by *Sky Fighter 3D* (fast arcade-sim sorties, dogfights, naval/ground strikes, hangar upgrades, solo offline + AI waves, and sharded multiplayer behind a clean transport adapter). Built with zero copied assets and zero runtime dependencies to target **Poki** and **CrazyGames**.

## 1. Core Boundaries & Isolation
- **`shared/` (Single Source of Truth):** Strictly typed versioned contracts — `StateSnapshot.ts`, `TerrainChunkMeta.ts`, `WfcSeedManifest.ts`, and `QualityTier.ts` (`'portal-fast' | 'standard' | 'cinema'`).
- **`src/sim/` (Deterministic Fixed-dt Core):** Pure right-handed Y-up SI simulation (`FIXED_DT_SEC = 1/60`, unit-quaternion 6-DOF integration, no Euler attitude storage, zero SDK/DOM imports). Includes real ISA aerodynamics, Oswald induced drag, stall, G-load/blackout, GPWS warnings, fuel burn, and 5 crash/collision fail states. Serves both `solo-offline` + AI waves and `multiplayer-shard` rooms identically.
- **`src/net/` (Transport-Agnostic Sharding):** Binary `APX2` codec with smallest-three quaternion quantization, `SpatialShardServer` (3D cell sharding + AOI filtering), `PredictionClient` (prediction + reconciliation + SLERP interpolation), `SoloOfflineTransport`, `LoopbackShardTransport`, and `WebSocketShardTransport`.
- **`src/platform/` (Isolated Portal SDK Boundary):** `PlatformAdapter` interface with `standalone`, `poki`, and `crazygames` adapters. All SDK calls (`gameplayStart` fired idempotently on first input, `gameplayStop`, ad hooks) and `try/catch`-guarded storage (`createSafeStorage`) live solely here. Zero custom fullscreen buttons; zero unapproved network calls.
- **`src/render/` (Rendering & VFX):** WebGPU primary renderer (`2048px` PCF directional shadow map, `Geometry Clipmaps`, `Texture Splatting`, shimmering cerulean ocean + volcanic islands, `Rayleigh Scattering`, `IBL`, depth-masked `Crepuscular Rays`, HDR bloom, `Interior Mapping`, `Wingtip Vortices`, `Shock Diamonds`, `Vapor Cone`). Non-WebGPU fallback is currently Canvas2D HUD; **planned next milestone:** first-class WebGL2 3D renderer fallback.
- **`src/workers/` (Off-Thread Baking):** Module Web Worker baking `Hydraulic Erosion` and `Wave Function Collapse` manifests off the main thread with transferable typed arrays and synchronous fallback.

## 2. QualityTier Matrix (`shared/QualityTier.ts`)
| Tier | Target | Shadow Map | Crepuscular Rays | Bloom | Clipmap Rings | Forest Cap |
|---|---|---:|---:|:---:|---:|---:|
| `'portal-fast'` | Mobile / Chromebook / WebGL2 | `0` (off) | `0` steps | Off | 3 | 800 |
| `'standard'` | Balanced desktop / portals | `1024px` | `10` steps | On | 4 | 2,600 |
| `'cinema'` | High-end desktop WebGPU | `2048px` | `18` steps | On | 4 | 5,200 |

## 3. Portal Compliance Checklist (Poki & CrazyGames)
- Relative asset paths (`vite.config.ts` `base: './'`), `index.html` at zip root, POSIX `/` zip paths.
- Packaged build: `apex-html5-crazygames.zip` (`~65.5 kB`, well below 50 MB Basic Launch / 20 MB mobile homepage / 1,500-file limits).
- 16:9 responsive full-viewport scaling, scroll prevention on `Space` / Arrow keys, gesture-unlocked Web Audio, `try/catch` storage wrapper, no custom fullscreen buttons, zero external ads/logins/network calls during Basic Launch.

## 4. Phased Status
1. **Foundation & Contracts (Complete):** Clean Git baseline, 3 rules (13/13 keywords + Portal Build Profile), 5 BOM-free skills, `shared/` contracts + `QualityTier`, `src/platform/` adapters.
2. **Core Flight, Physics, Ocean Strike & Sunset Canyon (Complete):** Quaternion 6-DOF with stall/induced-drag/G-load/crashes, GPWS/Betty warnings, `ARCADE` & `SIM INVERTED` controls, spring-arm chase / HUD / target-lock / crash cameras, naval fleet + wakes, curved glass HUD, Hangar upgrades & liveries (`createSafeStorage`), WFC airbase with Interior Mapping, AI waves/missiles/gates/flares, procedural audio, muted Edge WebGPU E2E.
3. **WebGL2 Fallback & Live Portal SDKs (Next):** First-class WebGL2 3D renderer for Firefox/Safari/older mobile, offline-baked erosion/IBL binary packs, and live Poki/CrazyGames SDK hookups for Full Launch.
4. **Live Multiplayer Relay (Optional):** External WebSocket shard relay speaking `APX2` for internet-wide matchmaking.
