# Apex-Fighter

Original browser-playable 3D fighter jet game built with TypeScript, Vite, WebGPU (with a first-class WebGL2 3D fallback and Canvas2D HUD fallback), procedural assets, deterministic fixed-dt quaternion 6-DOF physics, and zero runtime npm dependencies.

## Quick Start (Local)
```bash
npm install
npm run dev
```
Open the local URL printed by Vite in Chrome, Edge, Firefox, or Safari. Press `F3` in-flight to inspect the active renderer backend (`WEBGPU` or `WEBGL2`), FPS, quality tier, terrain pack hash, and VFX telemetry.

## Controls & Modes
- **Keyboard:** `W`/`↑` climb, `S`/`↓` dive *(inverted in Sim mode)* · `A`/`D`/`←`/`→` turn/bank · `Q`/`E` rudder · `Shift`/`+` speed up · `Ctrl`/`−` slow down · `F` afterburner toggle · `Space` 30 mm cannon · `J` AAM · `K` ASM · `X` flares · `C` camera cycle (`Chase` / `HUD` / `Lock`) · `V` lock cam · `P`/`Esc` pause · `R` retry · `M` mute · `1`/`2`/`3` quality · `F3` debug HUD.
- **Mobile / Tablet Touch:** Landscape thumbstick steering + right-side weapon buttons (`AAM`, `ASM`, `30mm`), left `FLR`, bottom-right `SPEED +` / `SPEED −`, top-left `||` & `CAM`, safe-area insets, and portrait rotate-to-landscape guard. Keyboards keep working simultaneously on tablets. Switch anytime via **INPUT: KEYBOARD / TOUCH**.
- **Tutorial:** Launches paused and dimmed with spotlight cutouts and green leader-line callouts (one step at a time). Click/tap the tutorial panel, click `NEXT` (`PLAY` on final step), or press `Enter` / `ArrowRight` to advance without firing weapons. `SKIP` resumes live flight; **Settings → Reset Tutorial** replays it.
- **Settings (`⚙ SETTINGS` on Title or Pause):** Audio volume & mute, steering sensitivity (`60%–150%`), graphics quality (`portal-fast` / `standard` / `cinema`), **auto quality** (gradual frame-pacing adjustment with manual override lock), **text size** (`Normal` / `Large`), control scheme, input mode, **touch height** (`Low` / `Mid` / `High` in touch mode), **auto-acceleration (OFF by default)**, reduced motion, and reset tutorial. Preferences save safely in `localStorage` with an in-memory fallback.
- **Career Mode (6 Stages · 60 Levels):**
  - Click **CAREER · LV 1/60** on the title screen to play all 6 stages sequentially (`Coastal Flight Academy`, `Tropical Archipelago`, `Himalayan Passage`, `Ocean Carrier Zone`, `Storm Highlands`, `Apex Frontier`).
  - Level 1 of each stage features a playable runway/carrier departure (~11.5 s, **Skip Intro** on repeat attempts).
  - Level 10 of each stage features a multi-phase fictional boss (`IRON GULL`, `REEF VIPER`, `SUMMIT CONDOR`, `AEGIS TITAN`, `TEMPEST SPECTRE`, and 4-phase finale `APEX SOVEREIGN` unlocking the **Career Complete** screen).
  - Saves separately in `apex_fighter_career_v1` so Quick Play progress stays untouched. Full catalog: [docs/CAREER_CATALOG.md](./docs/CAREER_CATALOG.md).
- **Quick Play Missions & Progression:**
  - `M1: OCEAN STRIKE` (Clear Daylight · Fleet Assault, unlocked) — sink the carrier, 3 destroyers & 2 oil rigs.
  - `M2: VALLEY INTERCEPT` (Golden Sunset · Gate Run + Strike, unlock via M1 clear or Tutorial) — clear 6 canyon gates & hit airbase sites.
  - `M3: IRON ARMADA` (Amber Dusk · Heavy Raid, unlock via M2 clear) — tougher dusk armada guarded by 5 fighters.
  - `M4: CANYON SHOWDOWN` (Crimson Haze · Ace Patrol, unlock via M3 clear) — defeat the 4-jet ace patrol & destroy base sites (no gates, no respawn).
- **Play Mode:** **Solo Offline** is fully playable immediately. **Multiplayer Lab** is a local in-browser simulation loopback only — live online rooms and servers are **not** connected yet.
- **Contact Us:** Direct support email (`support.apexfighter@gmail.com`) with clickable `mailto:` link, **Copy Email** button, and **Back** button.

## Commands
- `npm run typecheck` — strict TypeScript check (`npx tsc --noEmit`).
- `npm test` — run all Vitest unit tests (`npx vitest run`).
- `npm run bake:packs` — deterministically regenerate offline terrain, IBL, and BRDF packs in `public/packs/`.
- `npm run build` — standalone offline build in `dist/` (no portal SDK scripts or external requests).
- `npm run build:poki` — Poki SDK v2 build in `dist-poki/`.
- `npm run build:crazygames` — CrazyGames SDK v3 build in `dist-crazygames/`.
- `npm run package:portals` — build and verify `portal-submission/builds/apex-fighter-{standalone,poki,crazygames}.zip` (relative paths, file count & 20 MB mobile cap).
- `npm run test:e2e` — muted headless Edge WebGPU smoke test (`node tests/e2e/smoke.mjs`; also supports `--webgl2`, `--mock-poki`, and `--mock-crazygames`).

## Documentation
- [ARCHITECTURE.md](./ARCHITECTURE.md) — module boundaries, QualityTier matrix, portal build modes, and phase status.
- [docs/CAREER_CATALOG.md](./docs/CAREER_CATALOG.md) — complete 6-stage, 60-level Career Mode catalog, difficulty curve, and Pilot Ranks.
- [docs/PROGRESS.md](./docs/PROGRESS.md) — milestone log, verification notes, and limitations.
- [portal-submission/README.md](./portal-submission/README.md) — organized Poki & CrazyGames upload package (store copy, preview plan, real gameplay cover images, and build zip paths).
- [docs/PLAYTEST_GUIDE.md](./docs/PLAYTEST_GUIDE.md) — volunteer tester checklist, safe test-build sharing options & questionnaire.
- [docs/PORTAL_PRESENTATION.md](./docs/PORTAL_PRESENTATION.md) — store copy, Poki/CrazyGames media specs, thumbnail concepts & preview shot list.
- [docs/MULTIPLAYER_PLAN.md](./docs/MULTIPLAYER_PLAN.md) — honest audit and plan for future online friend rooms & co-op.
