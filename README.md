# Apex-Fighter

Original browser-playable 3D fighter jet game built with TypeScript, Vite, WebGPU (with a first-class WebGL2 3D fallback and Canvas2D HUD fallback), procedural assets, deterministic fixed-dt quaternion 6-DOF physics, and zero runtime npm dependencies.

## Quick Start (Local)
```bash
npm install
npm run dev
```
Open the local URL printed by Vite in Chrome, Edge, Firefox, or Safari. Press `F3` in-flight to inspect the active renderer backend (`WEBGPU` or `WEBGL2`), FPS, quality tier, terrain pack hash, and VFX telemetry.

## Controls
| Action | Keys |
|---|---|
| Pitch / Climb & Dive | `W`/`↑` climb, `S`/`↓` dive *(inverted in `SIM INVERTED` mode)* |
| Turn / Bank | `A`/`D` or `←`/`→` *(arcade mode caps bank and auto-levels wings)* |
| Rudder | `Q` / `E` |
| Speed Up / Slow Down | `Shift` / `+` faster, `Ctrl` / `−` slower *(or bottom-right buttons)* |
| Afterburner Toggle | `F` *(stays respected even while `AUTO-ACCEL: ON`; `Shift` boost re-engages AB)* |
| Auto-Acceleration | Toggle `AUTO-ACCEL: ON/OFF` on Title or Pause menu |
| Weapons & Flares | `Space` 30 mm cannon · `J` AAM missile · `K` ASM strike · `X` flares |
| Camera / Lock | `C` cycle (`Chase` / `HUD` / `Lock`) · `V` target-lock view |
| Utilities | `P` / `Esc` pause · `R` retry · `M` mute audio · `T` shift time of day · `1`/`2`/`3` quality tier · `F3` debug overlay · `N` toggle solo / shard loopback |

## Commands
- `npm run typecheck` — strict TypeScript check (`npx tsc --noEmit`).
- `npm test` — run all Vitest unit tests (`npx vitest run`).
- `npm run bake:packs` — deterministically regenerate offline terrain, IBL, and BRDF packs in `public/packs/`.
- `npm run build` — standalone offline build in `dist/` (no portal SDK scripts or external requests).
- `npm run build:poki` — Poki SDK v2 build in `dist-poki/`.
- `npm run build:crazygames` — CrazyGames SDK v3 build in `dist-crazygames/`.
- `npm run package:portals` — build and verify `apex-fighter-standalone.zip`, `apex-fighter-poki.zip`, and `apex-fighter-crazygames.zip`.
- `npm run test:e2e` — muted headless Edge WebGPU smoke test (`node tests/e2e/smoke.mjs`; also supports `--webgl2`, `--mock-poki`, and `--mock-crazygames`).

## Documentation
- [ARCHITECTURE.md](./ARCHITECTURE.md) — module boundaries, QualityTier matrix, portal build modes, and phase status.
- [docs/PROGRESS.md](./docs/PROGRESS.md) — Phase 3 milestone log, verification notes, and limitations.
