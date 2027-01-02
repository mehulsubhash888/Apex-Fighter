# Apex-Fighter — Phase 3 Progress Log

Local recovery checkpoint before Phase 3 edits: Git tag `checkpoint-pre-phase3` (`acbc8f1`).
Pre-existing user items preserved untouched: `M .gitignore` (`.promp/`), `?? prompt/`.
No commits pushed, no packages installed, no portal submissions or external uploads made.

---

## Baseline Audit (Verified)
- `main`, local `origin/main`, and live GitHub `refs/heads/main` matched at `acbc8f1` (Phase 1 aircraft + Phase 1.1 continuous amber-orange/blue exhaust flame).
- Verified gaps against `ARCHITECTURE.md`:
  - No WebGL2 3D renderer existed (`src/` fell back directly to a flat Canvas2D sky/ground gradient without 3D geometry or HUD target projection).
  - `src/render/renderer.ts` hardcoded `SHADOW_MAP_SIZE = 2048` and ran the shadow pass unconditionally even on `'portal-fast'` (`shadowMapSize: 0`) and `'standard'` (`1024`).
  - `src/main.ts` upgraded `platform.recommendedQuality === 'standard'` up to `'cinema'`.
  - Five static 512px procedural textures re-baked synchronously on every mission switch.
  - `src/platform/` stubs lacked `loadingStart`/`loadingFinished`, ad-start mute/pause callbacks, separate system mute in `src/audio/jetAudio.ts`, `visibilitychange` handling, mode-gated SDK script injection, CrazyGames `environment`, and between-sortie `showInterstitialAd()` calls.
  - Offline-baked erosion/IBL/BRDF binary packs did not exist yet.

---

## Task 1 — F-Key Afterburner Toggle (Complete)
- **Root cause:** Auto-acceleration forced `afterburner = true` every frame when not boosting/braking, canceling `KeyF`. The pre-existing local `afterburnerOverride` draft in `src/main.ts` prevented the main cancel bug, and we tightened three edge cases:
  1. `switchMission()` now resets `afterburner` / `afterburnerOverride`.
  2. `KeyF` only toggles during active flight (`isPlaying && !isPaused && alive && !missionComplete`).
  3. Holding `Shift` (boost) clears a manual OFF override to engage AB; braking below `0.62` drops AB and clears a forced-ON override.
- **Files:** `src/sim/flight.ts`, `src/main.ts`, `src/render/fallbackHud.ts` (`AB:ON/OFF` in `F3` debug panel only), `tests/afterburner-control.test.ts`.
- **Verification:** `tsc`, targeted `vitest` (`2/2` files, `9/9` tests), `vite build` (`267 ms`), and live muted Edge WebGPU check on M2 Valley Intercept (`AB:ON SHK 90%` → press `F`, wait `1.2 s` with `AUTO-ACCEL: ON` → `AB:OFF SHK 17%` → press `F` → `AB:ON SHK 96%`, `0` errors).

---

## M3.1 — Shared Render Foundation & Quality Fixes (Complete)
- **Files:** Added `src/render/renderTypes.ts`, `src/render/sceneData.ts`, `tests/m3-render-foundation.test.ts`; updated `src/render/mat4.ts` (`clipDepth: 'webgpu' | 'webgl' = 'webgpu'`), `src/render/textures.ts` (`getCachedProceduralTextures()`), `src/render/renderer.ts` (shared types/camera/packers, cached textures, `device.lost` flag, tier-sized shadow maps skipping pass on `0`), `src/render/fallbackHud.ts` (`'webgl2'` union), `src/main.ts` (honor `recommendedQuality`, cap DPR at `1.5` on `'portal-fast'`).
- **Verification:** `14/14` test files, `59/59` tests, `vite build` (`161 ms`).

---

## M3.2 & M3.3 — Full WebGL2 3D Fallback & Post-FX (Complete)
- **Files:** Added `src/glsl.d.ts`, `src/render/createRenderer.ts` (`WebGPU → WebGL2 → Canvas2D`), `src/render/webgl2Renderer.ts`, `src/render/shaders/gl/{fullscreen.vert,sky.frag,terrain.vert,terrain.frag,jet.vert,jet.frag,cone.vert,cone.frag,vortex.vert,vortex.frag,instBldg.vert,bldg.frag,ship.frag,instSimple.vert,instSimple.frag,post.frag}.glsl`, `tests/m3-webgl2-fallback.test.ts`; wired `src/main.ts` (`createApexRenderer` + `contextLost` canvas replacement recovery).
- **Coverage:** Sky (Rayleigh/Mie), clipmap terrain/ocean (manual bilinear `texelFetch` on `RGBA32F`), Phase 1 aircraft shading/models, continuous Phase 1.1 exhaust flame (amber-orange → blue in Sunset Canyon, feathered white-blue in Ocean Strike), vapor cone, wingtip vortices, WFC buildings + ship bridges (Interior Mapping), carrier/destroyers/oil rigs/radars/wakes, alpine trees, boulders, clouds, gates, particles, and optional `EXT_color_buffer_float` HDR bloom/crepuscular composite with clean inline-ACES LDR fallback.
- **Bugs caught & fixed during live visual verification:**
  1. `gl-inst` link error: `uMode` int uniform precision mismatch between vertex (`highp`) and fragment (`mediump`) — fixed with `precision highp int;` in `instSimple.vert.glsl`, `instSimple.frag.glsl`, and `post.frag.glsl`.
  2. Frame 2+ depth buffer was not cleared after the HDR post pass left `gl.depthMask(false)` — fixed by calling `glCtx.depthMask(true)` before `clear()` and after the post pass.
  3. Unshadowed WebGL2 canyon cliffs flared against bloom threshold `1.15` — raised canyon WebGL2 bloom threshold to `1.75` (`1.85` ocean).
- **Verification (muted headless Edge, WebGPU disabled):**
  - `gl_v2_m1_ocean.png` (`WEBGL2`, `81 FPS` SwiftShader, `0` errors/warnings): solid AF-22 Kestrel, continuous white-blue flame, fleet, wakes, burning rig, islands, ocean shimmer.
  - `gl_v2_m2_canyon.png` (`WEBGL2`, `70 FPS` SwiftShader, `0` errors/warnings): solid valley floor & mountains, gates, forest, Phase 1 jet, continuous amber-orange → blue flame.

---

## M3.4 — Offline-Baked Erosion, IBL & BRDF Packs (Complete)
- **Justification:** Runtime 48k-droplet canyon erosion took `> 1.6 s` during mission switch (and `~2–4.8 s` under CPU contention).
- **Files:** Added `scripts/bake-packs.mjs`, `src/render/bakedPackLoader.ts`, `public/packs/{manifest.json,terrain-ocean.bin,terrain-canyon.bin,ibl-ocean-15p15.bin,ibl-ocean-16p45.bin,ibl-canyon-17p28.bin,brdf-lut.bin}`, `tests/m3-baked-packs.test.ts`; wired `src/main.ts`, `src/render/renderer.ts`, `src/render/webgl2Renderer.ts`, `package.json` (`bake:packs`).
- **Parity & safety:** Exact bit-for-bit hash/byte parity verified against `generateErodedTerrainChunk()`, `bakeIblRadianceMipChain()`, and `bakeBrdfLut()`. Corrupt or mismatched-seed buffers are rejected and fall back seamlessly to `WorldBakeClient`. Total pack raw size `~636 kB` (`551.7 KiB` zipped total app!).
- **Fix:** Raised `tests/m3-baked-packs.test.ts` erosion-parity test timeout to `15_000 ms` after parallel load hit `5.66 s` against the `5 s` default.

---

## M3.5 — Portal SDK Adapters & Build Modes (Complete Locally)
- **Official SDK docs verified:**
  - CrazyGames HTML5 SDK v3: `https://sdk.crazygames.com/crazygames-sdk-v3.js` (`init`, `environment`, `game.loadingStart/loadingStop/gameplayStart/gameplayStop/happytime`, `ad.requestAd` with `adStarted/adFinished/adError`).
  - Poki SDK v2: `https://game-cdn.poki.com/scripts/v2/poki-sdk.js` (`init`, `gameLoadingFinished`, `gameplayStart/gameplayStop`, `commercialBreak/rewardedBreak`).
- **Files:** Updated `vite.config.ts` (mode-gated script injection: standalone zero-network, `poki` → `dist-poki/`, `crazygames` → `dist-crazygames/`), `src/audio/jetAudio.ts` (`setSystemMuted()` separate from user `muted`, cancels `speechSynthesis`), `src/platform/{types,standalone,poki,crazygames,index}.ts`, `src/main.ts` (`loadingStart`/`loadingFinished`, `onAdStart`/`onAdEnd` pause+mute+restore, `visibilitychange`, safe `90 s` interstitial cooldown never before first sortie ends), added `tests/m3-portal-sdks.test.ts`.
- **Verification:**
  - Unit mocks (`tests/m3-portal-sdks.test.ts`): passed.
  - Built HTML tag check: `dist` (`poki=False cg=False`), `dist-poki` (`poki=True cg=False`), `dist-crazygames` (`poki=False cg=True`).
  - Live muted Edge mock-SDK runs:
    - `webgpu_m1`: `Q:cinema`, `errors=0`, `glWarns=0`, `sdk=[]`.
    - `webgl2_poki_m1`: `Q:standard`, `errors=0`, `glWarns=0`, `sdk=["poki:init","poki:loadingFinished","poki:gameplayStart","poki:gameplayStop"]`.
    - `webgl2_cg_m2_bloomfix`: `Q:standard`, `errors=0`, `glWarns=0`, `sdk=["cg:init","cg:loadingStart","cg:loadingStop","cg:gameplayStart","cg:gameplayStop"]`.

---

## M3.6 — Packaging, Docs & Final Checks (Complete)
- **Files:** Added `scripts/package-portals.mjs`; updated `package.json` (`build:poki`, `build:crazygames`, `package:portals`), `tests/e2e/smoke.mjs` (`--webgl2`, `--mock-poki`, `--mock-crazygames`), `ARCHITECTURE.md`, `README.md`, `docs/PROGRESS.md`.
- **Final checks:**
  - `npx tsc --noEmit`: passed (`0` errors).
  - `npx vitest run`: `17/17` test files, `67/67` tests passed (`6.17 s`).
  - `npm run package:portals`:
    - `apex-fighter-standalone.zip`: `564,918` bytes (`551.7 KiB`), `10` files.
    - `apex-fighter-poki.zip`: `564,972` bytes (`551.7 KiB`), `10` files.
    - `apex-fighter-crazygames.zip`: `564,970` bytes (`551.7 KiB`), `10` files.
- **Known limitations / remaining items:**
  - Full `tests/e2e/smoke.mjs` now passes end-to-end across all 4 modes (muted Edge, SwiftShader, zero console/page/GL errors), including continuous `KeyS` dive → real `OCEAN SPLASHDOWN` → `#crash-modal` → `#retry-btn` recovery and post-first-sortie interstitial assertions:
    - **Why it previously timed out:** At `1280×720` default quality under SwiftShader, WebGPU rendered at `~1 rAF/sec`. With `clampedFrameDt = 0.05` and `GAME_TIME_SCALE = 0.58`, each frame advances `0.029 s` of sim time, so the `~1.15 s` dive + `1.6 s` debrief delay (`~95–99` frames) took `~95 s` wall-clock.
    - **Fix (test-only, zero physics changes):** `tests/e2e/smoke.mjs` keeps full `1280×720` default quality for Title, Chase HUD, and Cockpit checks, switches to `portal-fast` (`Digit1`) + `640×360` during the dive, holds `KeyS` continuously until `#crash-modal:not(.hidden)` opens (with diagnostic timeout logging), restores `1280×720` for the crash debrief capture, and verifies `#crash-reason-badge` and `#retry-btn` recovery.
    - **Verified E2E results (`ALL_DONE_EXIT=0`):**
      - WebGPU: `OCEAN SPLASHDOWN`, `diveRafs=99`, `17.9 s`, `retry` OK, `sdk=[]`, `0` errors/warnings.
      - WebGL2: `OCEAN SPLASHDOWN`, `diveRafs=98`, `19.1 s`, `retry` OK, `sdk=[]`, `0` errors/warnings.
      - WebGL2 + mock Poki: `OCEAN SPLASHDOWN`, `diveRafs=97`, `19.1 s`, `retry` OK, `sdk=["poki:init","poki:loadingFinished","poki:gameplayStart","poki:gameplayStop","poki:commercialBreak","poki:gameplayStart"]`, `0` errors/warnings.
      - WebGL2 + mock CrazyGames: `OCEAN SPLASHDOWN`, `diveRafs=98`, `21.0 s`, `retry` OK, `sdk=["cg:init","cg:loadingStart","cg:loadingStop","cg:gameplayStart","cg:happytime","cg:gameplayStop","cg:ad:midgame","cg:gameplayStart"]`, `0` errors/warnings.
    - **Fresh re-verification:** `npx tsc --noEmit` (`0`), `npx vitest run` (`17/17` files, `67/67` tests, `4.74 s`), `npm run build` (`243 ms`), `npm run package:portals` (`standalone 564918 B`, `poki 564972 B`, `crazygames 564970 B`, `10` files each).
  - Real audio playback was intentionally **not** tested (strictly muted checks only per user preference).
  - WebGL2 does not include a directional sun shadow map pass (keeps low-tier mobile GPUs fast); WebGPU retains tier-sized `1024/2048` PCF shadows.
  - Real mobile devices, Safari/Firefox native WebGL2, and live Poki Inspector / CrazyGames QA environments have **not** been tested yet (requires user portal accounts/submission).
  - Mobile touch steering remains absent since the circle D-pad was previously removed by user request.
  - `dist-poki/` and `dist-crazygames/` are untracked build output folders (pre-existing `.gitignore` was left untouched).

---

## UX, Onboarding, Settings, Progression & Portal Readiness Pass
Local recovery tag: `checkpoint-pre-ux-release-pass`.
- **Paused, dimmed step-by-step tutorial** (`src/meta/tutorial.ts`, `src/render/tutorialCallouts.ts`, `src/main.ts`, `index.html`): pauses simulation/audio/weapons while each step is active, renders an `evenodd` spotlight scrim around relevant controls, blocks stray pointer/keyboard input (`Space`/`J`/`W`/`A`/`S`/`D` never leak through), advances on panel click/tap, `NEXT` (`PLAY` on final step), `Enter`, or `ArrowRight`, supports `SKIP` and Settings reset, adapts copy for keyboard vs touch, awards `+250 CR` strictly once, and unlocks M2 on completion.
- **Settings panel & reduced motion** (`src/meta/settings.ts`, `src/audio/jetAudio.ts`, `index.html`, `src/main.ts`): adds top-right `⚙ SETTINGS` button and Pause entry with real Audio Volume slider (`masterGain`), Mute, Graphics Quality, Control Scheme, Input Mode, Steering Sensitivity slider (`60%–150%`), Auto-Acceleration (default **OFF** for new players, preserving saved `'on'`/`'off'`), Reduced Motion (`prefers-reduced-motion` default, disables CSS pulse/transitions, screen shake, and speed-rush lines), and Reset Tutorial.
- **Mission progression, M4 & skill challenges** (`src/sim/worldEvents.ts`, `src/sim/world.ts`, `src/meta/challenges.ts`, `src/meta/storageRepo.ts`, `shared/MetaContracts.ts`): adds `M4: CANYON SHOWDOWN` (4-fighter ace patrol with no sky gates and no respawn, ace leader `145 HP`), local unlock progression (`M1` → `M2` via M1 clear or Tutorial → `M3` → `M4`), best stars/clears tracking, and 4 self-paced one-time skill challenges in Hangar (`Clean Skies`, `Sharp Shooter`, `Ace Hunter`, `Rapid Strike`) with zero timers/FOMO.
- **Honest Solo / Multiplayer & Contact Us panels** (`index.html`, `src/main.ts`): clearly separates Solo Offline from the local-only Multiplayer Lab loopback test (zero fake room codes, explains hosting/moderation/cost requirements for online play) and adds a Contact Us placeholder marked *Awaiting owner details* with zero outbound requests.
- **Portal polish & checks:** Pause menu streamlined from 12 noisy buttons to 8 (`NEXT` disables cleanly with unlock hint while only M1 is unlocked), verified at `1280×720` (WebGPU) and `800×450` (WebGL2 touch), `564.9 KiB` zipped across standalone, Poki, and CrazyGames.

---

## Polish, Auto-Quality, Accessibility, Contact Us & Docs Pass
Local recovery tag: `checkpoint-pre-polish-pass` (`783924a`, preserving immediate `resize()` on manual quality toggle and top-positioned tutorial completion toast).
- **Auto graphics adjustment (`src/render/autoQuality.ts`, `src/main.ts`, `src/meta/settings.ts`):** Added hysteresis-guarded `AutoQualityGovernor` (3 s warmup, 24-sample rolling buffer, spikes > 250 ms ignored, steps down `cinema → standard → portal-fast` after sustained > 38 ms for 4 s with 12 s cooldown, optional recovery capped at ceiling after 22 s < 16.5 ms, never alters `FIXED_DT_SEC`). Enabled by default (`AUTO QUALITY: ON`); manual quality picks lock `AUTO QUALITY: OFF`.
- **Mission variety & first 30 s (`src/sim/worldEvents.ts`, `src/sim/world.ts`, `src/main.ts`, `index.html`):** Added distinct `atmosphereLabel`, `roleLabel`, `turbidity`, and `humidity` across M1–M4 while preserving baked IBL pack hours (`15.15`, `16.45`, `17.28`). M3 dusk fleet escalates HP/AA pacing; M4 ace patrol tightens fire cadence. Title adds `#mission-meta-tag` and HUD shows a brief opening objective cue during the first 4.5 s (hidden during tutorial/warnings).
- **Results screen & HUD polish (`index.html`, `src/main.ts`, `src/render/fallbackHud.ts`, `src/audio/jetAudio.ts`):** Added `★ NEW RECORD` pill, sortie vs challenge payout breakdown, `✓` challenge/unlock badges, `HOME PAGE` on Victory/Crash, dark text halos behind target/gate/HUD sub-labels, `LOCK` + gold diamond, `▲`/`◆` warning shapes, `!` low-fuel indicator, and subtle muted-aware UI chimes (`playUiClick`, `playUiConfirm`, `playUnlockChime`).
- **Accessibility & Contact Us (`index.html`, `src/meta/settings.ts`, `src/main.ts`):** Added `TEXT SIZE: NORMAL / LARGE` (`ui-large-text`), crisp `:focus-visible` outlines, `>= 44 px` touch targets, `TOUCH HEIGHT: LOW / MID / HIGH` discrete offset, compact 4-col Settings layout at `800×450`, and replaced Contact Us with **only** `support.apexfighter@gmail.com` (`mailto:` link, `COPY EMAIL` with clipboard + fallback feedback, and `BACK` button — zero pending text, studio name, forms, or social links).
- **Documentation (`docs/PLAYTEST_GUIDE.md`, `docs/PORTAL_PRESENTATION.md`, `docs/MULTIPLAYER_PLAN.md`, `README.md`, `ARCHITECTURE.md`):** Added optional playtest questionnaire + device checklist, Poki/CrazyGames store copy & media specs (kept outside runtime build folders), and honest future multiplayer plan with owner decisions.
- **Note:** Real physical phones/tablets, native Safari/Firefox, audible speakers, live portal QA dashboards, and real player playtests remain untested/pending owner action.

---

## Release Preparation, Compliance Fixes & Portal Assets Pass
Local recovery tag: `checkpoint-pre-release-prep` (`6fc0c9d`).
- **Practical compliance fixes:**
  - `src/platform/types.ts`, `src/platform/index.ts`, `src/main.ts`: added `shouldShowRewardedAdButton(target, environment)` so the optional `DOUBLE PAYOUT` ad button hides cleanly on `standalone`, CrazyGames Basic Launch (`environment: 'disabled'`), and blocked/unavailable SDKs.
  - `index.html`, `src/main.ts`: added lightweight zero-asset `#boot-loader` progress screen dismissed on `loadingFinished()`, plus mobile gesture protections (`-webkit-touch-callout: none`, `overscroll-behavior: none`, `-webkit-tap-highlight-color: transparent`, and context-menu suppression on canvas/HUD/stick only).
  - `scripts/package-portals.mjs`: switched Vite invocation to `process.execPath` + `node_modules/vite/bin/vite.js` (eliminating Node `[DEP0190]` warning), added explicit `<= 1,500`-file and `<= 20 MB` mobile raw-budget checks, and organized output zips directly under `portal-submission/builds/` (gitignored via `*.zip`).
- **Separate portal submission package (`portal-submission/`):**
  - `portal-submission/README.md`, `STORE_COPY.md`, `PREVIEW_PLAN.md` (store descriptions, feature list, controls, tags, video recording plans, and exact Poki/CrazyGames upload steps).
  - Real HUD-free WebGPU gameplay captures & exact-dimension covers in `portal-submission/images/`: `crazygames-landscape-1920x1080.png`, `crazygames-portrait-800x1200.png`, `crazygames-square-800x800.png` (title only), `poki-square-1080x1080.png` (text-free), and `raw-m{1..4}-*.png`.
- **Real playtesting guide (`docs/PLAYTEST_GUIDE.md`):** Updated with 3 safe sharing methods, 5–10 volunteer tester checklist, "would you play again?" questionnaire, and response tracker template.
- **Note:** Zero portal submissions, purchases, or multiplayer deployments were performed. Real device testing, audible audio check, muted video recording on a dedicated GPU, and volunteer playtests remain pending owner action.

---

## Career Mode Pass (6 Stages · 60 Playable Levels)
Local recovery tag: `checkpoint-pre-career-mode` (`fa86127`).
- **Phase A — Foundation (`shared/CareerContracts.ts`, `src/career/careerCatalog.ts`, `src/career/careerRepo.ts`):** Defined 6 distinct stages, 60 individually authored levels (`c-01`..`c-60`), smooth inter-stage difficulty curve (Stage `N+1` Lv 1 starts near Stage `N` Lv 8–9), Pilot Ranks (`0–180 ★`), and separate backward-compatible persistence (`apex_fighter_career_v1`, zero interference with Quick Play `apex_fighter_meta_v1`, deduplicated reward payouts).
- **Phases B & C — Departures, Bosses & All 6 Stages (`src/sim/world.ts`, `src/sim/worldEvents.ts`, `src/meta/storageRepo.ts`):** Added 6 playable `11.5 s` runway/carrier departures (with repeat skip), 6 multi-phase stage bosses (`S-01 IRON GULL` through 4-phase finale `S-06 APEX SOVEREIGN`), checkpoint gate refills, endurance timers, fair mission timers (`TIME EXPIRED`), and lightweight Stage 5 crosswind drift. Only the active stage's terrain pack loads at entry.
- **Phase D — UI & Polish (`index.html`, `src/main.ts`, `src/render/fallbackHud.ts`, `docs/CAREER_CATALOG.md`, `docs/PLAYTEST_GUIDE.md`):** Added clear **QUICK PLAY** vs **CAREER MODE** title entry, 6-card Stage Select, 10-card Level Select with detail strip, in-flight Departure bar + Skip Intro button, Boss HP/Phase bar, Checkpoint toast, Career Results modal, and special Level 60 **Career Complete** screen. All existing Quick Play missions, tutorial, Settings, Contact Us (`support.apexfighter@gmail.com` only), and portal SDK hooks preserved.
- **Bundle size:** Only `+15.5 KiB` zipped total (`584.0–584.1 KiB` across standalone, Poki, and CrazyGames).

---

## Distinct Career Stages Pass (6 Unique Maps, Routes, Palettes & Clear Departures)
Local recovery tag: `checkpoint-pre-distinct-stages` (`1419d0a`).
- **Six distinct procedural eroded terrains (`src/sim/worldEvents.ts`, `shared/CareerContracts.ts`, `src/career/careerCatalog.ts`, `src/terrain/erosion.ts`):** Widened `WorldBiome` with `coast`, `archipelago`, `himalaya`, `carrier`, `storm`, and `frontier` while leaving Quick Play `ocean`/`canyon` and `public/packs/` bit-for-bit untouched (`0 KB` extra download!). Added periodic heightfields:
  - Stage 1 (`coast`): western cliff mainland, sweeping sandy bay, breakwater islets (`AF-COAST` at `[-540, 108, -540]`).
  - Stage 2 (`archipelago`): ring of 7 coral/volcanic islands encircling a shallow turquoise lagoon & central sea spire (`AF-ATOLL` at `[-760, 108, -860]`).
  - Stage 3 (`himalaya`): towering `1,380 m` knife-edge snow peaks flanking a winding S-curved glacial valley (`AF-SUMMIT` at `[0, 114, -460]`).
  - Stage 4 (`carrier`): deep open sapphire sea (`< 70 m` seabed across the central basin) with outer-edge islands only (`AF-FLEET` at `[-1520, 106, -980]`) and a persistent scenic Carrier Strike Group on low-target/departure levels (`c-31`+).
  - Stage 5 (`storm`): flat-topped terraced basalt highland mesas, fractured ravines, and twin storm crags (`AF-STORM` at `[280, 106, -540]`).
  - Stage 6 (`frontier`): symmetrical sculpted basalt caldera and twin monolith citadel spires (`AF-APEX` at `[0, 112, -560]`).
- **Per-stage routes, caching & interactive departures (`src/sim/world.ts`, `src/main.ts`):** Distinct stage-specific gate courses and target pools (with `findOpenWater()` enforcing open-water placement on water stages and `terrainHeightAt` clearances on all 60 levels), bounded 2-entry in-memory stage terrain cache for instant intra-stage level switches, and pitch + throttle + gentle bank/steer quaternion response during all 6 departures (compatible with keyboard and touch).
- **Lightweight per-stage palettes (WebGPU + WebGL2, zero extra textures):** Packed `stageStyleId` (`0` = Quick Play unchanged, `1..6` = Career Stage) into unused `postParams.z` (WGSL) and `uStageStyle` (GLSL) across sky, terrain/water, fog, buildings, ships, and clouds — adding crisp azure coast, bright turquoise reefs, lowered Himalayan snowline (`320–480 m`), golden-glint deep navy ocean, brooding storm clouds, and indigo-magenta twilight.
- **Departure corridor fix (`src/render/sceneData.ts`):** Visual screenshot review caught conifers blocking land-stage takeoff views (`c-21`, `c-41`, `c-51`, especially mobile `gl_stage3_800.png`). Excluded trees and boulders inside `|x| < 130, -360 < z < 960` on land maps and re-verified screenshots cleanly.
- **Verification:** `npx tsc --noEmit` (`0`), `npx vitest run` (`24/24` files, `101/101` tests), `npm run package:portals` (`standalone 589.4 KiB`, `poki 589.4 KiB`, `crazygames 589.4 KiB`, `10` files each), 18-level desktop WebGPU run (`c-01,c-05,c-10, c-11,c-15,c-20, c-21,c-25,c-30, c-31,c-35,c-40, c-41,c-45,c-50, c-51,c-55,c-60`) + 6-stage mobile WebGL2 `800×450` run (`c-01,c-11,c-21,c-31,c-45,c-60`) + re-capture of fixed `c-21/c-41/c-51` & `gl_stage3_800`, all 4 `smoke.mjs` modes (`0` errors/warnings), `ux_release_verify.mjs`, and `touch_regression.mjs`.
- **Remaining limitations:** Real phones/tablets, Safari/Firefox WebGL2, audible speakers, live Poki/CrazyGames QA dashboards, and volunteer playtests remain untested. WebGL2 intentionally omits directional sun shadows on land valleys to keep mobile GPUs fast.

---

## Test-Only All-Unlocked Build & Full Edge QA Pass
- **Isolated test-unlock build (`src/career/testBuild.ts`, `vite.config.ts`, `src/career/careerRepo.ts`, `src/main.ts`, `scripts/package-test-unlock.mjs`, `package.json`):** Added `--mode test-unlock` outputting strictly to `dist-test-unlock/` and `portal-submission/builds/apex-fighter-test-unlock.zip` (`~589.6 KiB`). Uses compile-time `__APEX_TEST_UNLOCK__` so Vite/Rollup dead-code-eliminates all test badges, unlock overrides, and the isolated save key (`apex_fighter_career_test_v1`) from `dist/`, `dist-poki/`, and `dist-crazygames/`. Added automated leak guards to `scripts/package-portals.mjs`.
- **Departure HUD fix (`src/sim/world.ts`):** Screenshot review caught stale `M 1.24` / `RA 220m` readouts during Career departures (`602 kph`). Now updates `player.vfx.mach`, `player.aglMeters`, `afterburner`, and `shockDiamondIntensity` accurately from live rollout speed and ground clearance.
- **Playtest & sharing guide (`docs/PLAYTEST_GUIDE.md`):** Documented all 4 build paths, same-Wi-Fi phone instructions for accessing all 6 stages, free HTTPS sharing options (unlisted vs public, `$0` tiers), and a physical phone checklist clearly separated from Edge emulation.
- **Remaining limitations:** Emulated touch testing in Edge does **not** prove performance, thermals, multi-touch comfort, or audio quality on real phones. Zero external deployments or portal submissions were performed.

---

## Owner-Reported Physical-Test Fixes Pass (AI Avoidance, Stationary Starts, Compulsory Tutorial, Water Sinking)
Local recovery tag: `checkpoint-pre-owner-fixes` (`42d5814`).
1. **Priority 1 — AI aircraft terrain/structure avoidance (`src/sim/world.ts`):**
   - Added `sampleObstacleFloor(x, z)` covering terrain, water, naval carriers/destroyers/oil rigs, fuel/radar targets, departure surfaces, and WFC `structureObstacles` (`hangar`, `tower`, etc.) on every map.
   - Enforced safe clearance via `clearSpawnAltitude(...)` on initial spawns, boss spawns, and AI respawns; tightened canyon orbit radii (`380 + i * 65`); added multi-point forward (`140–700 m`) + flanking (`±36° @ 320 m`) avoidance sensing; added swept anti-penetration guardrail lifting any AI jet above `floor + 34 m` with unit-quaternion upward pitch.
2. **Priority 2 — Stationary runway / carrier deck starts for all 6 Career stages (`src/terrain/erosion.ts`, `src/workers/bakeWorker.ts`, `src/workers/bakeClient.ts`, `src/sim/flight.ts`, `src/sim/world.ts`, `src/render/sceneData.ts`, `src/render/fallbackHud.ts`, `src/main.ts`):**
   - Added optional `departurePlateau` flattening on land stages (`0, 108, 570`).
   - All 6 Stage Lv 1 departures (`c-01, c-11, c-21, c-31, c-41, c-51`) start truly stationary (`0 kph · M 0.00 · RA 0m · throttle 0 · afterburner false`) on a grounded runway strip (`deckY = 96.5` seaside/island pier, `108.6` land) or the Stage 4 carrier flight deck (`x = -4, z = 710, deckY = 106.2`, `STAGE_4_DEPARTURE_CARRIER_FLEET`).
   - Added grounded concrete apron piers extending down to `deckY - 28` beneath the departure hangar and control tower (with bridge taxi connectors and muted tinted glass `0.22 / 0.30`), cleared coastal departure corridors of trees/boulders, moved the departure HUD banner cleanly below the top mission bar (auto-sized with touch vs keyboard prompts), prevented phantom afterburners when returning `Home` from a Career departure, and retained optional `Skip Intro` on repeat attempts.
3. **Priority 3 — Compulsory first-time tutorial (`src/meta/tutorial.ts`, `index.html`, `src/main.ts`):**
   - Auto-launches paused, dimmed 5-step green callout tutorial on first launch for new players and old `{ completed: false, skipped: true }` saves (`compulsory = !completed`, `canSkip = !compulsory`, `skip()` blocked while compulsory, `SKIP` hidden).
   - Added inline `#tutorial-input-switch` (`KB → TOUCH` / `TOUCH → KB`) inside `#tutorial-pill` so hybrid devices are never trapped. Protected `Settings → Replay Tutorial` so uncompleted newcomers cannot unlock Skip early; returning completed players load straight onto the Title screen and keep optional skippable replays.
4. **Priority 4 — Water sinking visuals (`src/sim/worldEvents.ts`, `src/sim/world.ts`, `src/render/particlePool.ts`, `src/render/sceneData.ts`, `src/render/shaders/entitiesAndVfx.wgsl`, `src/render/shaders/gl/instBldg.vert.glsl`, `src/render/webgl2Renderer.ts`, `src/main.ts`):**
   - Destroyed `carrier`, `destroyer`, and `oilrig` targets sink smoothly over `7.0 s` (`sinkProgress 0 → 1`), tilt in 3D via existing `instTint.xy` (`uIsShip > 0.5` in WebGL2 so buildings stay upright), emit `'water-sink'` foam/bubble puffs every `0.28 s`, hide wakes once destroyed, stop underwater fire plumes past `0.72`, and remove cleanly (`sunkRemoved = true`) with unchanged mission completion and reward rules.
- **Verification:**
  - `npx tsc --noEmit` (`0`), `npx vitest run` (`25/25` files, `106/106` tests, including new `tests/owner-fixes.test.ts`).
  - `npm run package:portals` (`standalone`, `poki`, `crazygames` all `592.7 KiB`, `10` files, zero test-unlock leaks) and `npm run package:test-unlock` (`592.7 KiB`).
  - `tests/e2e/smoke.mjs`: `webgpu`, `--webgl2`, `--mock-poki`, and `--mock-crazygames` all exit `0` (`0` errors/warnings; steps cleanly through compulsory tutorial with `SKIP` hidden).
  - Muted Microsoft Edge visual passes (`owner_fixes_e2e.mjs` + `verify_fixes_pass2.mjs`, `0` errors): confirmed compulsory tutorial first launch, `KB ↔ TOUCH` switch, `Space` shielding, reload persistence, legacy skipped-only save enforcement, skippable Settings Replay, all 6 grounded stationary departures (`0 kph · M 0.00 · RA 0m`) on WebGPU `1280×720` and Stage 1/4 on WebGL2 `800×450` touch, Title safety after returning Home, Stage 4 carrier roll (`364 kph V1 ROTATE`) to climb-out (`657 kph · RA 207m`), AI flight clearances over `c-25`/`c-45`/`c-60`, and M1 fleet hit/fire start (`FLEET 1/6 · SCORE 1200 x2`) in WebGPU & WebGL2.
- **Honest limitations:** On M1 sinking captures, the fast flyover jet (`~1540 kph`) passed ahead of the destroyed ships before `sinkProgress` completed, so the full `0 → 1` tilt/descent/removal sequence was verified deterministically in `tests/owner-fixes.test.ts` rather than orbiting continuously behind the ship in Edge. Physical phones/tablets, Safari/Firefox WebGL2, real speakers, multi-touch comfort, and volunteer playtests remain untested.

---

## Continuous Video Visual Gameplay QA Pass (Microsoft Edge + Test-Only Orbit Camera)
Recorded continuous `.mp4` videos in muted headless Microsoft Edge (using existing system `ffmpeg.exe`, zero downloads/installs) and visually inspected every video and close-up frame.
- **Test-only QA tooling (strictly excluded from release/portal builds):** Added `window.__apexTestQa` strictly behind `IS_TEST_UNLOCK_BUILD` (`dist-test-unlock/` only) to orbit ships/oil rigs through `0% → 100%` sinking (`observeTarget`, `sinkTarget`, `getTelemetry`). Added `__apexTestQa` to the leak-guard check in `scripts/package-portals.mjs` (`dist/`, `dist-poki/`, and `dist-crazygames/` confirmed zero leaks; `469.65 kB` vs `471.25 kB`).
- **Real visual & gameplay bugs caught by watching videos and FIXED:**
  1. **Stage 6 (`frontier`) cliff wall directly across runway climb-out (`src/terrain/erosion.ts`):** `citadelWall` crossed `x = 0` at `z = 120..300`, causing the jet/camera to clip through the ridge right after liftoff in `04_all6_departures_webgpu.mp4` (`00:16.000`). Multiplied both Stage 6 `citadelWall` and Stage 3 `backCols` by `wallMask`, leaving wide dramatic canyon runways (`< 180 m` elevation across `z = 720..-200` asserted in `tests/owner-fixes.test.ts`). Re-verified visually in `06_s6_frontier_fixed_dep.mp4` (`0 → 338 kph → liftoff → through Gate 1, SCORE 300 x2 → 409 m`, zero clipping).
  2. **Detached radar masts on tilting sinking ships (`src/render/sceneData.ts`):** Rotating radar offsets did not rotate with `sinkRoll`/`sinkPitch`. Added `rotateShipLocalPoint(lx, ly, lz, roll, pitch, yaw)` so carrier/destroyer radars stay bolted to their tilted masts all the way under the waves.
  3. **Oversized sinking fireballs and white foam discs blocking the ship (`src/render/particlePool.ts`, `src/main.ts`):** Tightened `spawnWaterSinkPuff()` to crisp small waterline bubbles/steam wisps and reduced destroyed-ship `spawnShipFirePlume()` to `0.34` scale stopping past `sinkProgress >= 0.38`, so the tilting hull stays clearly visible until submerged. Also cleared the HUD canvas when the test-only orbit camera hides HUD.
  4. **Career → Home → Quick Play `M1` switch bug (`src/main.ts`):** Returning Home from Career and clicking Quick Play skipped reloading `M1` because `switchMission()` returned early when `missionId === activeMissionId` without checking `!active.world.careerLevel`. Fixed (`missionId === activeMissionId && !active.world.careerLevel`), verified in `03_gl800_mobile_dep_and_sink.mp4`.
  5. **Minor polish (`src/main.ts`):** Hide `SKIP INTRO [ENTER]` once `departureLiftoff && aglMeters >= 35`.
- **Verified continuously in `.mp4` videos (`0` console/page errors):**
  - `01_tutorial_flow.mp4`: Fresh launch compulsory tutorial (`SKIP` hidden), `KB → TOUCH` → `KB`, `Space` shielded, 5-step completion (`+250 CR & M2 unlocked`), reload straight to Title, legacy skipped-only save forces tutorial once.
  - `02_sinking_webgpu_all3.mp4` (WebGPU `960×540`): Full `0 → 100%` sinking of `carrier-1`, `ddg-1`, and `rig-1` with tilted radar masts, cut wakes, tight foam, underwater fire cutoff, and zero floating remnants.
  - `03_gl800_mobile_dep_and_sink.mp4` (WebGL2 `800×450` touch): Stage 4 carrier deck start (`0 kph → 77 kph → 284 kph → 822 kph, 289 m`), Career → Home → Quick Play `M1`, full `ddg-1` and `rig-1` sinking with zero floating remnants.
  - `04_all6_departures_webgpu.mp4` & `06_s6_frontier_fixed_dep.mp4`: All 6 Career departures from `0 kph` stationary on grounded runways/carrier deck through liftoff and transition into normal flight.
  - `05_ai_career_all6.mp4` & `07_qp_ai_flight.mp4`: Continuous moving AI observation (`minClearanceM`: `S1 255.1 m`, `S2 255.1 m`, `S3 134.1 m`, `S4 255.1 m`, `S5 113.2 m`, `S6 145.4 m`, `M1 194.8 m`, `M2 130.9 m`, `M4 130.9 m`).
- **Final automated checks:** `npx tsc --noEmit` (`0`), `npx vitest run` (`25/25` files, `106/106` tests), `npm run package:portals` (`standalone/poki/crazygames 592.8 KiB`, `10` files, zero test leaks), `npm run package:test-unlock` (`593.4 KiB`), `tests/e2e/smoke.mjs` (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames` all `0`, `0` errors/warnings).
- **Still unverified:** Real physical phones/tablets (GPU frame pacing, thermals, multi-touch comfort, notches/bars), Safari/Firefox WebGL2, real speakers/audio, and live volunteer playtests. Minor cosmetic note seen strictly from the close-up `portal-fast` orbit camera: faint wave stripe aliasing at steep close-range angles and hollow open ends on oil-rig horizontal cylinder tanks when sliced by the water plane.

---

## Cinematic 4-Choice Home Screen Redesign & Chained Multiplayer Lock
- **Exactly four home choices (`index.html`, `src/main.ts`):** Replaced the crowded title screen buttons with:
  1. Top-right frosted Settings gear icon (`#title-settings-btn`, `46×46 px`).
  2. Large left **Career** glass card (`#career-open-btn`, jet glyph + live `#career-card-sub` badge: `LV X/60` or `TEST · ALL 60`).
  3. Large right **Multiplayer** locked glass card (`#multiplayer-locked-btn`) overlaid with lightweight inline SVG diagonal metallic X chains bolted into four corner rivets and a beveled 3D-shaded metallic padlock at the exact intersection (dual-stroke shadow pass, zero expensive SVG blur filters, `pointer-events: none` so clicks/taps pass straight through, keyboard-focusable without `aria-disabled="true"`).
  4. Gold-trimmed **Hangar** button (`#hangar-open-btn`) centered below.
- **Multiplayer under-development notice (`#mp-dev-modal`):** Clicking, tapping, or pressing `Enter`/`Space` on the locked Multiplayer card opens **“Multiplayer is under development.”** with an **OK** button, keyboard dismissal (`Escape`/`Enter`/`Space`), backdrop dismissal, and `4.5 s` auto-dismiss. Existing local Multiplayer Lab remains available via Pause → Mode without appearing as public online multiplayer.
- **Moved controls (zero lost features):**
  - Integrated **Quick Play** (`M1`–`M4` mission pills + `#play-btn` **`QUICK PLAY`**) directly inside the dedicated Career screen (`#career-stages-modal`) alongside the 6 stages, stars, `BACK TO HOME`, and `CONTINUE CAREER`.
  - Moved extra title switches cleanly into **Settings** (`#settings-modal`, all 12 controls preserved, `REPLAY TUTORIAL` now launches straight into live tutorial play when triggered from Title, **Contact Us** shows only `support.apexfighter@gmail.com`).
  - Placed **Daily Rewards** (`#daily-open-btn`) cleanly in the Hangar header (`#hangar-modal`) with a consistent **BACK** footer button.
  - Kept `#title-ctrl-hint` subtle, dynamic for Keyboard vs Touch, and shortened on compact screens (`<= 540px` height / `<= 520px` width).
  - Updated `window` keydown guard so pressing `Enter`/`Space` on any focused home button (including locked Multiplayer) activates that button instead of bypassing into Quick Play.
- **Bugs caught & fixed during visual QA:** Removed duplicate legacy `#career-open-btn` pill CSS rules that made Career oval instead of matching Multiplayer's rounded card; removed `aria-disabled="true"` on `#multiplayer-locked-btn` so touch taps and assistive tools treat it as interactive; updated `tests/e2e/smoke.mjs` to wait for `#boot-loader` fade and open Quick Play from Career when tutorial is already complete.
- **Verification:** `npx tsc --noEmit` (`0`), `npx vitest run` (`25/25` files, `106/106` tests), `npm run package:portals` (`standalone/poki/crazygames 595.7 KiB`, `10` files, zero test leaks), `npm run package:test-unlock` (`596.3 KiB`), `home_redesign_qa.mjs` (`0` errors, desktop `1280×720` WebGPU + mobile `800×450` WebGL2 touch, exact 4 choices, zero overlap/clipping, keyboard + tap + auto-dismiss verified, Contact email verified, compulsory tutorial verified), and all four `tests/e2e/smoke.mjs` modes (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames` all `0`, `0` errors/warnings).

---

## Home Background Jet Showcase Loop & Strict Home/Gameplay Separation
- **Root causes fixed:**
  1. While on Home (`!isPlaying`), `frame()` previously stepped real combat physics with blind sinusoidal input, causing AA flak, fuel drain, enemy fire, or terrain collision to crash the background jet and open `#crash-modal` (`Retry / Hangar / Home Page`).
  2. `boot()` auto-launched `startPlay()` for fresh profiles before visitors clicked a mission, popping the tutorial overlay immediately on website open.
  3. Returning Home from Career skipped reloading the clean Quick Play showcase, `closeHangar()` could re-show crash/victory modals when `!isPlaying`, and `Enter`/`Space` on Home could bypass into gameplay.
- **Changes (`src/sim/world.ts`, `src/render/sceneData.ts`, `src/main.ts`, `tests/owner-fixes.test.ts`, `tests/e2e/smoke.mjs`):**
  - Added dedicated `showcaseMode` closed-loop cruise in `SimulationWorld.stepFixed()`: smooth elliptical right-bank loop anchored at Quick Play spawn (`(0, 272, 540)` Ocean / `(0, 312, 620)` Canyon), ≥ `125 m` above `sampleObstacleFloor()`, constant `health = 100`, `fuel = 100`, `alive = true`, unit-length quaternion attitude, zero stall/warnings/damage/missiles/tracers/events/score, gentle ambient ship wakes clamped inside open water away from islands, and high-altitude non-firing AI jets.
  - Updated `SharedCameraRig` `'orbit'` mode to rotate its rear-quarter offset (`(-8.5, 2.4, 25)`) by the jet's unit quaternion so the jet stays continuously framed cleanly around 360° loops without flipping nose-on.
  - Kept `boot()` on the 4-choice Home screen (`showcaseMode = true`) even for fresh profiles; compulsory first-time tutorial starts only after deliberately launching Quick Play or Career Lv 1.
  - Gated `scoreTracker`, `world.drainEvents()`, `crashModal`, `victoryModal`, `closeHangar()` debrief reopen, `KeyC`, and `Enter`/`Space` launch behind `isPlaying`; updated `goHome()` to silence engine audio, close open modals, restore `showcaseMode = true`, and reload the Quick Play ocean showcase when returning from Career.
- **Verification:**
  - `npx tsc --noEmit` (`0`), `npx vitest run` (`25/25` files, `107/107` tests — includes new `20,000`-tick / `333 s` `showcaseMode` regression test for both Ocean & Canyon under full-dive zero-throttle pilot input).
  - `npm run package:portals` (`standalone/poki/crazygames 596.6 KiB`, `10` files, zero test leaks) and `npm run package:test-unlock` (`597.2 KiB`).
  - `tests/e2e/smoke.mjs` (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames`): all `0` (`0` GL warnings, `0` console errors, `0` page errors; verifies clean Home load with no auto-tutorial/crash popup, deliberate launch through Career → Quick Play, compulsory tutorial, crash/retry, and expected SDK logs).
  - **5+ minute Microsoft Edge Home soak tests (`home_soak_qa.mjs`, muted, real GPU):**
    - Desktop `1280×720` WebGPU: **`307 s`**, **`41,192` frames** (`~129.8–145.7 FPS`), mid-soak Settings/Career/Hangar/Multiplayer modals opened & closed cleanly, returning Home from **Quick Play M1** (`+15 s`) and **Career Lv 1** (`+20 s`) both restored the clean Home showcase, `0` console errors, `0` page errors, `0` popups.
    - Mobile landscape `800×450` WebGL2 + touch emulation: **`306 s`**, **`41,573` frames** (`~128.8–143.4 FPS`), mid-soak modal taps clean, returning Home from **Quick Play M1** (`+15 s`) restored clean Home showcase, `0` console errors, `0` page errors, `0` popups.
    - Note: Edge touch emulation on the development laptop does not replace physical phone/tablet testing.

---

## Optional Vercel Web Analytics (Strictly Opt-In for Vercel Web Build)
- Integrated remote PR #1 (`c214226` / `@vercel/analytics@2.0.1`) via clean merge (`npm i @vercel/analytics`, `0` vulnerabilities) and replaced unconditional top-level `inject()` with strict build- and runtime-gated initialization in `src/platform/vercelAnalytics.ts`.
- **Build-level hard isolation (`vite.config.ts`, `scripts/build-vercel.mjs`, `scripts/package-portals.mjs`, `scripts/package-test-unlock.mjs`):**
  - Enabled only when `VITE_ENABLE_VERCEL_ANALYTICS === 'true'` **and** build mode is not `poki`, `crazygames`, or `test-unlock`.
  - Pre-resolution Vite plugin (`apex-vercel-analytics-gate`) aliases `@vercel/analytics` to a no-op module whenever disabled, ensuring Vite 8 / Rolldown emits zero analytics chunks into standalone, Poki, CrazyGames, or test-unlock builds even if `VITE_ENABLE_VERCEL_ANALYTICS=true` is set in the shell.
  - Added `/_vercel/insights`, `va-script`, `vercel-analytics`, and `@vercel/analytics` leak guards to both packaging scripts.
- **Privacy & resilience (`src/platform/vercelAnalytics.ts`):**
  - Page views only; `sanitizeAnalyticsEvent` strips query strings and hashes and drops non-pageview custom events (zero names, emails, saved progress, or PII).
  - Runtime portal guards skip initialization if `window.PokiSDK`, `window.CrazyGames`, `meta[name="apex-platform"]`, or `meta[name="apex-build"]="test-unlock"` is present; failures are caught so gameplay stays unaffected if analytics is blocked/offline.
- **Verification:** `npx tsc --noEmit` (`0`), `npx vitest run` (`26/26` files, `110/110` tests including `tests/vercel-analytics.test.ts`), `npm run build:vercel` (`dist-vercel/` `80` modules with `/_vercel/insights` active), forced-env isolation checks (`build:poki`, `build:crazygames`, `build:test-unlock` all `79` modules, `0` leaks), `npm run package:portals` (`596.6 KiB`, `10` files, `0` leaks), and `npm run package:test-unlock` (`597.2 KiB`, `0` leaks).

---

## Home Screen Sub-Button Layout (Hangar + Tutorial Columns)
- **Layout (`index.html`):** Wrapped **Career** + **Hangar** and **Multiplayer** + **Tutorial** inside `.home-col` flex columns inside `.home-cards`, placing **HANGAR** centered directly below **CAREER** and **TUTORIAL** centered directly below **MULTIPLAYER** with matching `.home-sub-btn` pill sizing (`176×44 px` desktop, `158×44 px` mobile landscape, balanced `12 px` / `9 px` gaps). Preserved top-right Settings gear, metallic X chains + padlock on Multiplayer, title, cinematic background, and keyboard/touch control hint strip.
- **Tutorial button safety (`src/main.ts`):** Kept visible label `TUTORIAL` (matching `HANGAR`) with newcomer glow and `aria-label` distinction (`+250 CR` hint vs `Replay Tutorial`). Guarded `#tutorial-open-btn` click so first-time players keep `compulsory = true` (`SKIP` hidden) while returning players trigger skippable replay without erasing `completed: true`; ignored double clicks while loading and reloaded `m2-valley-intercept` cleanly when returning from Career.
- **Verification:** `npx tsc --noEmit` (`0`), `npx vitest run` (`26/26` files, `110/110` tests), `npm run package:portals` (`596.7 KiB`, `79` modules, `0` leaks), `npm run package:test-unlock` (`597.3 KiB`, `79` modules, `0` leaks), and Microsoft Edge QA (`home_nav_qa.mjs` — `0` errors on both desktop `1280×720` WebGPU and mobile `800×450` WebGL2 touch; exact `0 px` center alignment, mouse/keyboard `Enter`/touch tap verified, compulsory first-time tutorial + returning replay verified).

---

## Mobile UX Overhaul: Floating Analog Joystick, Left-Handed Layout & Multitouch Hardening
- **Recovery tag:** `checkpoint-pre-mobile-joystick` (`71b6e75`).
- **Floating & fixed joystick (`src/input/touchControls.ts`, `index.html`, `src/main.ts`):**
  - Added configurable `computeDefaultSteeringZone(...)` (lower-left by default, mirrored lower-right for left-handed layout, dynamically cleared below `#slot-flare` and clear of `#throttle-stack` strictly on boot/resize/setting changes — zero layout reads during `pointermove`).
  - Added `computeFloatingStickRadius(...)`, `isPointInZone(...)`, `isSignificantViewportResize(...)`, normalized diagonal clamping, deadzone (`0.12`), and exposed `originX`/`originY`/`maxRadius` on `VirtualFlightStick`.
  - Floating stick stays hidden until first touch inside the zone, spawns anchored at the exact thumb origin (partial edge clipping handled cleanly via `overflow: hidden` on `#hud-chrome`), uses lightweight translucent cyan/green ring + dark hairline halo (no drag blur), hides immediately on release, and spawns fresh at the next touch position.
  - Preserved Fixed Joystick mode alongside Floating (`STEERING: FLOATING` default for new touch players, saved locally) and added reversible `LAYOUT: RIGHT-HAND / LEFT-HAND` option (`apex_touch_stick_mode_v1`, `apex_touch_hand_v1` in `src/meta/settings.ts`).
- **Proactive mobile UX fixes discovered & resolved:**
  1. Upgraded `FLR`, `AAM`, and `ASM` buttons to instant `pointerdown` (preserving keyboard `click` when `e.detail === 0`) to eliminate mobile click delay and duplicate touch/mouse triggers.
  2. Added instant `.lit` toggle in `bindHold` (`SPEED +`, `SPEED −`, `30mm`) and cleared `.lit` in `releaseAllTouchControls()` so low-FPS devices get immediate visual feedback.
  3. Added `touch-action: none` / `overscroll-behavior: none` on `#hud-chrome` while preserving `pan-y` scrolling inside modals; separated `touch-stick-zone` (`z-index: 3`) below buttons (`z-index: 10`).
  4. Hardened reset on `pointercancel`, `lostpointercapture`, `blur`, `visibilitychange`, `adStart`, pause, menu open, Home, retry, mission switch, orientation change, significant resize (`>= 40 px` or portrait flip), and input/steering/handedness mode switches.
  5. Updated touch tutorial (`src/render/tutorialCallouts.ts`, `src/main.ts`) to spotlight `#touch-stick-zone` in floating mode, update live on `KB ↔ TOUCH` toggle, remove clipping `RELEASE · AUTO-LEVEL` canvas label, hide `openingCueText` while `TRAINING COMPLETE` toast is visible, fix `640×360` `CAM` / radar spacing, and span `CONTACT US` full width (`grid-column: 1 / -1`) in landscape Settings.
  6. **Pre-existing bug caught by QA & fixed (`src/render/renderer.ts`, `src/main.ts`):** `dispose()` lacked an `isDisposed` guard, causing 67 `WEBGPU_UNCAPTURED` `used in submit while destroyed` console errors during `beforeunload` / page reload. Added `isDisposed` in `renderer.ts` and `loadingSortie = true` in `beforeunload`.
- **Verification:**
  - `npx tsc --noEmit` (`0`), `npx vitest run` (`26/26` files, `114/114` tests including 4 new floating joystick regression tests in `tests/device-and-touch.test.ts`).
  - `npm run package:portals` (`standalone 599.1 KiB`, `poki 599.2 KiB`, `crazygames 599.2 KiB`, `79` modules, `0` leaks) & `npm run package:test-unlock` (`599.7 KiB`, `79` modules, `0` leaks).
  - `mobile_joystick_qa.mjs` (muted Edge): **`[webgpu] ALL_17_CHECKS_PASS`**, **`[webgl2] ALL_17_CHECKS_PASS`**, **`ERRORS: 0`, `PAGE_ERRORS: 0`**, all 6 viewports (`640×360`, `800×450`, `844×390`, `960×540`, `1024×768`, `1280×720`) zero button overlap, portrait guard & pause verified, settings reload persistence verified, `floating_joystick_webgpu.mp4` (`23` frames) recorded & inspected.
  - All 4 `tests/e2e/smoke.mjs` modes (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames`): exit `0`, **`0` GL warnings, `0` console errors, `0` page errors**.
  - Updated `docs/PLAYTEST_GUIDE.md` with the 12-item physical-phone checklist. Physical phone/tablet testing remains pending.

---

## Waterborne Sinking Speed Increase (3× / +200% Faster)
- **Changes (`src/sim/world.ts`, `src/render/particlePool.ts`, `src/main.ts`, `tests/owner-fixes.test.ts`):**
  - Exported `WATER_SINK_DURATION_SEC = 7.0 / 3.0` (`≈ 2.33 s`) and `WATER_SINK_PUFF_INTERVAL_SEC = 0.28 / 3.0` (`≈ 0.093 s`), applied uniformly to all sinking waterborne types (`carrier`, `destroyer`, `oilrig`).
  - Scaled `spawnWaterSinkPuff` lifetimes by `1/3` (`0.22–0.40 s` foam/bubbles, `0.32–0.50 s` steam wisps, crisper splash velocity) and added optional `lifeScale` to `spawnShipFirePlume` (`0.34` on sinking hull smoke, `0.55` on ship-explosion blasts) so particles fade cleanly with the shorter descent while live-burning fire columns remain untouched.
  - Preserved smooth `sinkEase` tilting, aligned `rotateShipLocalPoint()` radar masts, mission timing, scoring, and rewards unchanged.
- **Verification:**
  - `npx tsc --noEmit` (`0`), `npx vitest run` (`26/26` files, `114/114` tests; updated `tests/owner-fixes.test.ts` to assert halfway tilt at `~1.17 s`, non-premature removal at `2.10 s`, and clean removal of all 3 vessel types by `2.50 s` while surviving destroyers/rigs stay afloat and score stays unchanged).
  - `npm run package:portals` (`standalone 599.1 KiB`, `poki/crazygames 599.2 KiB`, `79` modules, `0` leaks) & `npm run package:test-unlock` (`599.7 KiB`, `79` modules, `0` leaks).
  - Continuous Microsoft Edge `.mp4` recordings (`fast_sink_qa.mjs`, `errors: 0`, `pageErrors: 0`, visually inspected):
    - **WebGPU (`960×540`):** `carrier-1` `2.42 s` sim (`4.15 s` wall), `ddg-1` `2.35 s` sim (`4.07 s` wall), `rig-1` `2.43 s` sim (`4.22 s` wall).
    - **WebGL2 (`800×450`):** `carrier-1` `2.37 s` sim (`4.08 s` wall), `ddg-1` `2.43 s` sim (`4.18 s` wall), `rig-1` `2.36 s` sim (`4.06 s` wall).
    - Confirmed smooth tilt, attached radar masts, compact foam/smoke dissipating cleanly after submersion, and zero floating remnants. *(Wall-clock reflects `GAME_TIME_SCALE = 0.58`.)*

---

## First-Person Cockpit Camera, Synchronized Warnings, 360° Flight & Manual Attitude Control
- **Recovery tag:** `checkpoint-pre-cockpit-360` (`5f660d5`).
- **Unrestricted 360° flight & manual attitude default (`src/sim/flight.ts`, `src/sim/worldEvents.ts`, `src/sim/world.ts`, `src/meta/settings.ts`, `src/main.ts`, `index.html`):**
  - Changed `stepFighter6Dof` default `autoLevelRoll` from `true` → `false` and added `FlightAssistMode = 'manual' | 'auto-level'` (`apex_flight_assist_v1`, default `'manual'`), exposed as **Settings → `FLIGHT ASSIST: MANUAL / AUTO-LEVEL`**.
  - Manual mode removes bank-angle clamps and automatic wings-/pitch-leveling: releasing pitch retains pitch; releasing roll/bank retains bank (both keyboard and floating/fixed touch joystick). Full 360° vertical loops, rolls, and sustained inverted flight operate continuously through unit quaternions `[x, y, z, w]` without gimbal lock or camera flips. Optional `AUTO-LEVEL` assist remains available in Settings.
- **Cockpit camera & 4-mode cycle (`src/render/renderTypes.ts`, `src/render/sceneData.ts`, `src/render/renderer.ts`, `src/render/webgl2Renderer.ts`):**
  - Extended `CameraViewMode` with `'front'` and defined `GAMEPLAY_CAMERA_ORDER = ['chase', 'cockpit', 'front', 'target']` (`CHASE → COCKPIT → FRONT → LOCK`), cycled via `C` (guarded against key repeat) or the mobile `CAM` chip while preserving Home's independent `'orbit'` showcase loop.
  - Attached both `'cockpit'` (`[0, 1.56, -1.65]`) and `'front'` (`[0, 1.35, -7.8]`) directly to the aircraft unit quaternion (zero smoothing lag, inverted flight without flips) and hid the exterior player jet/ordnance in both views across WebGPU and WebGL2.
- **Original cockpit overlay & live synchronized warnings (`src/render/cockpitOverlay.ts`, `src/render/fallbackHud.ts`, `index.html`, `src/main.ts`):**
  - Built `buildCockpitTelemetry()` and `drawCockpitOverlay()`: swept outer canopy arch/pillars, subtle upper-corner glass reflections (disabled under Reduced Motion), dark-haloed 360° quaternion pitch ladder (`-90°..+90°`, dashed below horizon) + nose waterline mark, and compact lower-center anti-glare console with 3 live digital MFDs:
    - Left `FLT DATA`: `HDG`, `SPD`, `MCH`, `ALT`, `AGL`, `G` (desktop).
    - Center `ADI` ball: rotating quaternion sky/earth hemispheres, horizon bar, `P/R` digital readout, and `INV` tag.
    - Right `SYS/WARN`: `FUEL`/`HULL` bars (side-by-side compact `FL`/`HP` bars on phones) + 2×4 annunciator matrix (`PULL UP`, `TERRAIN`, `STALL`, `OVER-G`, `CRIT HP`, `MISSILE`, `OVERSPD`, `LO FUEL`) synchronized with simulation warnings (color + symbol + text; steady under Reduced Motion).
  - Adapted HUD in Cockpit mode to hide duplicate outer Chase arcs, moving tapes, and speed/alt/fuel pills while keeping targets, FPM, gun pip, top bar, radar, and P1/P2 warning banners.
  - Cleared `cam-cockpit` on crash/Home; hid `departureHud` while `TRAINING COMPLETE` toast shows; tucked touch `#throttle-stack` cleanly to the far corner in `cam-cockpit` below `720 px` width to keep `640×360` clear; made `#reset-tut-btn` full-width in Settings for symmetric desktop (2-col) and mobile landscape (4-col) grids.
- **Verification:**
  - `npx tsc --noEmit` (`0`), `npx vitest run` (`27/27` files, `118/118` tests, including new `tests/cockpit-and-360.test.ts` and updated `tests/career-mode.test.ts`, `tests/platform-and-controls.test.ts`, `tests/m3-render-foundation.test.ts`).
  - `npm run package:portals` (`standalone/poki/crazygames` `602.5 KiB` zip, `81` modules, `0` leaks) & `npm run package:test-unlock` (`603.6 KiB` zip, `81` modules).
  - `cockpit_360_qa.mjs` (muted Edge, `dist-test-unlock/`):
    - **Desktop WebGPU (`1280×720`)**: `0` console/page errors; `cameraCycleSequence: ["cockpit","front","target","chase","cockpit"]`; stationary `S1-L1` runway (`0 kph`, `0m AGL`); `sawInvertedLoop: true` (`minUpY: -0.996`); pitch retained inverted (`+11° → +10°` over 1 s), bank retained (`-22.1° → -19.6°` over 1 s); all 7 simultaneous warnings + Reduced Motion + Restart/Home clears verified; continuous `cockpit_360.mp4` visually inspected.
    - **Mobile Landscape WebGL2 (`800×450` touch + `640×360` clearance)**: `0` console/page errors; `#cam-chip` cycle verified; floating touch drag released inverted (`roll -164.8° → -163.4°`, zero stuck input after pause/resume); `sawInvertedLoop: true` (`minUpY: -0.993`); multi-warnings + Restart/Home clears verified; continuous `cockpit_360.mp4` and unblocked `640×360` screenshots inspected cleanly.
  - All 4 `tests/e2e/smoke.mjs` modes (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames`, updated for 4-mode `KeyC` cycle): exit `0`, **`0` GL warnings, `0` console errors, `0` page errors**.
  - Physical phone/tablet hardware testing remains pending.

---

## Colorblind-Safe High-Contrast HUD & 3D Gate Ring Palette
- **Shared palette (`src/render/hudPalette.ts`):** Created a single source of truth replacing ambiguous blue/green rings with distinct **Amber**, **Cyan**, **Purple**, and **Red** tokens paired with unique outlines, dash patterns, and shapes across **Cockpit, Chase, and Front** views:
  - **Next 3D Sky Gate:** bold solid **Amber** (`#ffb020`) with dark contour rim + 4 subtle cardinal gold ticks + steady glow (no harsh `5 rad/s` strobe) + matching **Amber double-diamond** projected marker and radar diamond.
  - **Upcoming 3D Sky Gates:** calm **Cyan** (`#22d3ee`) 12-segment dashed ring with dark rim backing.
  - **Cleared 3D Sky Gates:** muted **Royal Purple** (`#a855f7`) 16-tick ring with dark rim backing.
  - **Gun Aim Pip:** idle open **Cyan** (`#38e8ff`) crosshair ring with 4 cardinal ticks → locked bold **Amber** (`#ffd23f`) double concentric ring with diagonal ticks + dark halo.
  - **Flight Path Marker (`─o─`):** normal solid **Purple** (`#c084fc`) winged circle → stall dashed **Red** (`#ff3b30`) winged circle with inner `×` + dark halo.
  - **Target Brackets & Radar:** dark hairline backing behind hostile Red brackets, locked Amber corner brackets/diamonds, curved outer HUD arcs, weapon reload arcs (Cyan ready, Purple 30mm cannon, Amber empty), solid Cyan radar outer bezel, and dashed Purple inner range ring.
- **Shader parity & HDR tuning (`src/render/shaders/entitiesAndVfx.wgsl`, `src/render/shaders/gl/instSimple.vert.glsl`, `src/render/shaders/gl/instSimple.frag.glsl`, `src/render/sceneData.ts`):**
  - Switched both WebGPU and WebGL2 gate shaders to premultiplied-alpha output with dark silhouette rim contours (`ndv`) and state-specific angular dash patterns via local ring XY coordinates (`atan2` seam-free interpolation).
  - Compensated WebGPU ACES filmic HDR desaturation so Amber/Cyan/Purple gate rings match WebGL2 punch against bright daytime skies.
  - Aligned Cockpit ADI ring bezel & dark backing (`src/render/cockpitOverlay.ts`) and Chase/Front HUD (`src/render/fallbackHud.ts`) to `HUD_RING_PALETTE`.
- **Verification:**
  - `npx tsc --noEmit` (`0`), `npx vitest run` (**`28/28` files, `121/121` tests**, including new `tests/hud-palette.test.ts` verifying RGB separation, 9 unique patterns, and `packFleetAndGates` color packing).
  - `npm run package:portals` (`standalone/poki/crazygames` `604.6–604.7 KiB` zip, `82` modules, `0` leaks) & `npm run package:test-unlock` (`605.8 KiB` zip, `82` modules).
  - `hud_rings_qa.mjs` (muted Edge, visually inspected across coastal runway, snow mountains, storm highlands, sunlit water, bright sky/sun stall, Cockpit/Chase/Front): **WebGPU `1280×720` `cinema`** (`errors: 0, pageErrors: 0`) & **WebGL2 `800×450` `portal-fast` touch** (`errors: 0, pageErrors: 0`).
  - All 4 `tests/e2e/smoke.mjs` modes (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames`): exit `0`, **`0` GL warnings, `0` console errors, `0` page errors**.
  - Physical phone/tablet hardware testing remains pending.

---

## Restore Original Arcade Controls & Remove Airflow/Stall Gameplay System
- **Restored comfortable arcade defaults (`src/sim/flight.ts`, `src/sim/world.ts`, `src/meta/settings.ts`, `index.html`, `src/main.ts`):**
  - Switched default `flightAssist` back to `'auto-level'` (`autoLevelRoll: true` default in `stepFighter6Dof`) and bumped `SETTINGS_KEYS.flightAssist` from `'apex_flight_assist_v1'` → `'apex_flight_assist_v2'` so legacy `v1` `'manual'` saves migrate cleanly back to comfortable arcade controls without losing any other saved preference.
  - Restored gentle `±38°` arcade bank cap, smooth automatic wing leveling on release, exact world-`+Y` heading integration via quaternion left-multiply (zero residual turning during wing leveling, zero drift back or circling), and consistent steering responsiveness across playable speeds.
  - Kept `A`/`D`, Arrow keys, horizontal floating/fixed mobile joystick steering, `W`/`S` climb/dive, optional `Q`/`E` rudder trim, and optional **Settings → `FLIGHT ASSIST: MANUAL`** 360° mode working.
- **Removed player-facing airflow/stall system (`src/sim/flight.ts`, `src/sim/world.ts`, `src/sim/worldEvents.ts`, `src/sim/careerCatalog.ts`, `src/audio/jetAudio.ts`, `src/render/hudPalette.ts`, `src/render/cockpitOverlay.ts`, `src/render/fallbackHud.ts`, `src/render/renderTypes.ts`, `src/render/sceneData.ts`, `src/main.ts`):**
  - Disabled stall triggering (`stallActive = false` always), stall nose/wing drops, post-stall lift collapse, stall separation drag, loose velocity alignment, stick-shaker/voice/beep `'STALL'` warnings, camera stall buffet, red dashed stall FPM, `'STALL'` `WarningCode`, and career catalog `"stall awareness"` text.
  - Replaced Cockpit's `'STALL'` annunciator lamp with live amber **`TGT LCK`** target-lock lamp while keeping cosmetic engine/wing trails, vapor cone, clouds, terrain collisions, altitude limits, GPWS `PULL UP`/`TERRAIN`, `OVER-G`, and mission logic intact.
- **Verification:**
  - `npx tsc --noEmit` (`0`), `npx vitest run` (**`28/28` files, `122/122` tests**; updated `tests/real-physics-and-crash.test.ts`, `tests/cockpit-and-360.test.ts`, `tests/hud-palette.test.ts`, `tests/m3-render-foundation.test.ts`).
  - `npm run package:portals` (`standalone/poki/crazygames` `604.4–604.5 KiB` zip, `82` modules, `0` leaks) & `npm run package:test-unlock` (`605.5 KiB` zip).
  - `arcade_controls_qa.mjs` (muted Edge, 3 continuous `.mp4` videos + stall-free Cockpit screenshot visually inspected, **`0` console/page errors**):
    - Legacy `apex_flight_assist_v1 = 'manual'` migrated cleanly to `'auto-level'`.
    - Desktop WebGPU (`1280×720`): `KeyD` `+58.9° / +39° → 60.2° / 0°`, `KeyA` `-58.9° / -39° → 301.1° / 0.1°`, `ArrowRight` `+44.9° / +40.3° → 44.8° / -0.1°`, `ArrowLeft` `-43.6° / -40.3° → 316.5° / 0.1°`, alternating `A→D→A→D` level at `277–287 m` (`pitch 0.0°`), `86.1°` slow climb `sawStallFlag: false` (+`23.8°` turn works immediately), pause+blur+resume `0°` drift.
    - Mobile WebGL2 (`800×450` touch): floating gentle right `+8.9° / +8.3° → 9.2° / 0°`, floating right/left `+37.9° / -35.9° → 0°`, fixed right/left `+48.7° / -47.4° → 0°` — **`0.0°` heading drift after settle across all 9 turn tests!**
  - All 4 `tests/e2e/smoke.mjs` modes (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames`): exit `0`, **`0` GL warnings, `0` console errors, `0` page errors**.
  - Physical phone/tablet hardware testing remains pending.

---

## Mobile Touch Control Redesign (Floating Joystick + 4-Way D-Pad + Single-Tap Afterburner)
- **Left side — Dynamic joystick (`src/main.ts`, `index.html`, `src/input/touchControls.ts`):** Preserved existing floating (and optional fixed) joystick behavior: up climbs, down descends, right turns right, left turns left, diagonals combine, appears at initial thumb position, resets cleanly on release, keeps gentle `±38°` arcade banking and smooth auto wing leveling.
- **Right side — 4-way D-pad (`index.html`, `src/main.ts`, `src/sim/flight.ts`):**
  - Replaced touch `#throttle-stack` with a 3×3 CSS grid `#touch-dpad` (`▲ SPD+`, `◀ ROL L`, `▶ ROL R`, `▼ SPD−`) visible strictly in `body.input-touch` (desktop keeps `#throttle-stack` and keyboard/mouse bindings unchanged).
  - Added optional `manualRoll` on `PilotInput` so holding `◀` / `▶` continuously rolls the aircraft left/right completely decoupled from horizontal turn steering (`0.0°` heading drift). On release, wings smoothly return to `0°` along the shortest arc using full `[-π, +π]` bank angle (with a `preBankForClamp` guard so releasing past `40°` never snaps back in one frame).
  - Adjusted compact `@media (max-width: 720px)` D-pad horizontal offset (`right/left: 110px`) to leave an 8 px gap beside `#slot-cannon` on `640×360` Chase, and tucked `#touch-dpad` neatly in `cam-cockpit` so it clears the Cockpit instrument console.
- **Single-tap visible aircraft for afterburner (`src/input/touchControls.ts`, `src/main.ts`, `index.html`):**
  - Added `hitTestAircraftTap()` and `AircraftTapTracker` (`pointerId`-owned, rejects drags > `14 px`, long presses > `380 ms`, cancels, and has zero double/triple-tap timers or special actions).
  - Enabled `pointer-events: auto; touch-action: none` on `#hud-canvas` (`z-index: 2`, below `#touch-stick-zone` at `z-index: 3` and HUD buttons at `z-index: 10`) strictly under `body.input-touch`, toggling `toggleAfterburnerKey(abControl, false)` only on a clean single tap on the projected player aircraft in Chase/Target views.
- **Tutorial callout polish (`src/render/tutorialCallouts.ts`):** Adapted touch step 1 (`BOOST`) callouts for the stacked D-pad (`SPEED UP` above-left of `SPD+`, `SLOW DOWN` on the outer side of `SPD−` using an optional `bottomMarginOverride`), clearing `ROL L`/`ROL R`, `30mm · HOLD`, and the bottom tutorial bar cleanly on both `800×450` (right & left-handed) and `640×360`.
- **Verification:**
  - `npx tsc --noEmit` (`0`), `npx vitest run` (`28/28` files, `124/124` tests, including 2 new tests in `tests/device-and-touch.test.ts`).
  - `npm run package:portals` (`standalone` `605.6 KiB`, `poki` `605.7 KiB`, `crazygames` `605.7 KiB`, `82` modules) & `npm run package:test-unlock` (`606.8 KiB`, `82` modules).
  - `mobile_dpad_qa.mjs` & `tut_shot_check.mjs` (muted Edge touch emulation on WebGL2 `800×450` / `640×360` + desktop WebGPU `1280×720`, `0` console/page errors, `overlaps: []`, `offscreen: []` across all 5 layouts):
    - Dynamic joystick UP/DOWN/diagonal (`+13.6 m / +24.4°`, `-16.7 m / -27.7°`, diag `+16.5 m / +29.9° hdg / +27.8° bank`) & LEFT/RIGHT (`±28.2–30.1° hdg → 0.0°` drift after release).
    - D-pad `▲` throttle `0.85 → 1.0` (`1047 → 1071 kph`), `▼` throttle `1.0 → 0.22`.
    - D-pad `▶` / `◀` independent roll `±62.1°` (`0.0°` heading drift during roll, auto-leveled to `-5.4°/+3.1°` on release); release from `43.7°` progressed smoothly to `47.6°` at +32 ms (zero snap) before leveling to `-2.6°`.
    - Single-tap aircraft toggled AB `true → false → true`; drag, long press, empty sky, `ROL L`, `SPD−`, and stick zone taps never toggled AB; double tap returned same AB state (`true → true`) and triple tap toggled net once (`true → false`) with no special actions.
    - Multitouch: joystick + `SPD+` (`+36.5° hdg, +16.9 m, thr 1.0`), joystick + `ROL R` (`lit: true, +90.3° bank`), joystick + aircraft tap (`AB true → false` while steering continued `+23.7° hdg`), `touchCancel` left zero stuck inputs (`anyDpadLit: false, drift 0.4°`).
    - Desktop WebGPU `1280×720`: `#touch-dpad` hidden, `#throttle-stack` visible, `KeyD` turned `+34.6°` and leveled, `KeyF` toggled AB, mouse click on aircraft did not toggle AB.
  - All 4 `tests/e2e/smoke.mjs` modes verified cleanly.
  - Physical phone/tablet hardware testing remains pending (touch checks used Edge touch emulation).

---

## Cinematic Home Screen (Multi-Route Showcase & Camera Director)
- **Root cause replaced (`src/sim/world.ts`, `src/render/sceneData.ts`):** Previously `showcaseMode` flew a single fixed `310×420 m` ellipse using `sin`/`cos` with a scripted bank angle, and `orbit` camera locked to a static rear-quarter offset right behind the title letters.
- **New `HomeShowcaseController` (`src/sim/homeShowcase.ts`, zero DOM, zero per-frame allocations):**
  - Compiled & cached Catmull-Rom splines across 4 distinct scenic routes verified against actual `terrain-ocean.bin` and `terrain-canyon.bin` heightfields (`4096×4096 m`), joined through exact C1-aligned Hub `S` & Hub `N` portals with collinear lead-in/out waypoints and equalized hub altitudes (`0.00 m` vertical step, smooth tangent velocity, curvature-derived RH Y-up banking capped at `±32°`, smooth leveling on straightaways):
    - **Ocean (`m1-ocean-strike`, default Home):** `ocean-carrier` (starboard carrier & burning destroyer pass), `mountain-pass` (East Mountain Island `302 m` peak flank), `islands-clouds` (West Island `184 m` + climb to `685 m` toward cloud layer), `wide-scenic` (expansive fleet panorama).
    - **Canyon (`sunset-canyon`):** matching 4-route valley-floor, East `1200 m` ridge, West `1231 m` peaks, and high canyon-panorama network.
  - Uses deterministic seeded PRNG (`createSeededRng`) with least-visited selection to avoid immediate route repeats or two-route ping-pong.
  - Swept 5-distance lookahead + wingtip probes (`±24 m`, up to `680 m` ahead) against live `sampleObstacleFloor()` (including moving carrier, destroyers, rigs, WFC towers) with rate-limited smooth climb fallback.
  - Reuses existing renderer, world, quaternion math (`quatNormalizeInPlace`, `quatRotateVec3Into`, `quatSlerpInto`, `writeLookAtQuat`), and `SharedCameraRig`.
- **Home camera director (`src/sim/homeShowcase.ts`, `src/render/renderTypes.ts`, `src/render/sceneData.ts`):**
  - Cycles calmly across 5 zero-roll shots (`rear-tracking`, `side-tracking`, `wide-scenic`, `flyby`, `distant-scenic`) with 5.5–11.5 s dwell, terrain/obstacle floor clearance (`+30 m` + 4-point radius + midpoint LoS check), upper-sky framing above `"ORIGINAL 3D AIR COMBAT"` / `"Apex-Fighter"`, and deliberate clean cuts for flyby/side-swap transitions.
  - All gameplay camera modes (`chase`, `cockpit`, `front`, `target`, `crash`), flight physics, mobile D-pad, joystick, and single-tap afterburner remain completely untouched.
- **Lifecycle & accessibility (`src/main.ts`):**
  - Suspends showcase stepping & rendering when `document.hidden && !isPlaying` and resets `prevMs` on resume (verified `0.00 m` hidden movement, `8.24 m` over `120 ms` resume).
  - Calm stationary hero composition under `reducedMotion` without altering saved settings; cleanly resets on `goHome()` and clears `showcaseMode` immediately on launching a sortie.
- **Verification:**
  - `npx tsc --noEmit` (`0`), `npx vitest run` (**`29/29` files, `130/130` tests**, including 6 new tests in `tests/home-showcase.test.ts` and passing 5.5-minute Home soak in `tests/owner-fixes.test.ts`).
  - `npm run package:portals` (`standalone`/`poki`/`crazygames` `611.8 KiB` zip, `83` modules, `+6.2 KiB` delta) & `npm run package:test-unlock` (`613.0 KiB` zip).
  - Home performance benchmark (`home_perf_bench.mjs`, muted Edge, RTX 3050):
    - Desktop WebGPU `1280×720` `cinema`: `144.0 → 144.1 FPS` (`avgMs: 6.94`, `p95: 7.1`, `max: 7.9`, `0` >33ms/50ms).
    - Mobile WebGL2 `800×450` `portal-fast`: `144.0 → 144.1 FPS` (`avgMs: 6.94`, `p95: 7.1`, `max: 9.5`, `0` >33ms/50ms).
  - `home_cinema_qa.mjs` (muted Edge, visually inspected screenshots + `home_webgpu_live.mp4`, `0` errors): all 4 routes and all 5 shots verified live, Settings & Hangar open/close OK, Reduced Motion stationary hero composition OK, start-game clears showcase & return-Home restores it cleanly, zero popups on Home, Mobile WebGL2 `800×450` verified.
  - All 4 `tests/e2e/smoke.mjs` modes verified cleanly.
  - Note: physical phone/tablet hardware and live audio remain untested.

---

## Micro-Interaction Polish Pass (Menus, States, Focus Management & Accessibility)
- **Shared CSS design system (`index.html`):**
  - Added reusable timing/color tokens (`--ix-fast: 70ms`, `--ix-med: 140ms`, `--ix-dialog: 165ms`, `--ix-ease`, cyan/green/gold/red accents), gated all hover states behind `@media (hover: hover) and (pointer: fine)` to eliminate sticky mobile touch hovers, added subtle `60–70 ms` `:active` press scaling (preserving `#slot-flare` / `#skip-departure-btn` centering transforms), crisp per-role `:focus-visible` outlines (cyan global, gold Hangar, green Tutorial, silver Multiplayer), and OS `@media (prefers-reduced-motion: reduce)` parity with the in-game `REDUCED MOTION` setting.
  - Restrained `165 ms` `opacity` + `transform` modal entrance (`ixModalIn`), zero continuous idle animations, and subtle Settings gear rotation when hovered or open (`body.settings-open .gear-btn`).
- **Clear state feedback (`index.html`, `src/main.ts`):**
  - **Settings:** Added `.setting-on` (emerald left bar + wash, `aria-pressed="true"`), `.setting-off` (muted slate, `aria-pressed="false"`), and `.setting-choice` (cyan left bar) across all 12 Settings buttons so ON/OFF and selected values read at a glance.
  - **Hangar:** Added `role="tablist"` / `role="tab"` / `aria-selected` with a bottom cyan active bar, styled equipped aircraft/liveries as calm emerald `✓ EQUIPPED` badges (`.is-equipped`, `disabled` instead of yellow buy styling) vs cyan `EQUIP` (`.is-equip`) and gold `UNLOCK`, and reused `audio.playUiClick()` / `audio.playUnlockChime()` with zero hover 3D preview rebuilds.
  - **Contact Us:** Added `.ix-copy-ok` / `.ix-copy-err` states around clipboard confirmation text (cleared on reopen).
  - **Career, dialogs & HUD:** Preserved locked dashed states and `cursor: not-allowed`; added subtle active press feedback across Career stage/level cards, Play/Continue/Replay/Next/Back/Home, and gameplay HUD buttons (`#pause-btn`, `#cam-chip`, `.hud-slot`, `.chev-btn`, `.dpad-btn`) without altering controls, input timing, floating joystick, D-pad, multitouch, or single-tap afterburner.
- **Keyboard focus trap & focus restoration (`src/main.ts`):**
  - Added reusable `pushModalFocus` / `popModalFocus` + topmost-modal `Tab` / `Shift+Tab` trapping across all dialogs (Settings, Hangar, Contact, Mode, Daily, Multiplayer notice, Career Stages/Levels, Pause/Victory/Crash) with clean opener focus restoration on close/Escape and reset in `goHome()`.
- **Verification:**
  - `npx tsc --noEmit` (`0`), `npx vitest run` (**`29/29` files, `130/130` tests**).
  - `npm run package:portals` (`standalone` `613.6 KiB`, `poki`/`crazygames` `613.7 KiB`, `+1.8 KiB` zip delta) & `npm run package:test-unlock` (`614.9 KiB`).
  - `micro_ix_qa.mjs` (muted Edge, before/after screenshots visually inspected across Settings, Hangar Aircraft/Liveries, Career Stages/Levels, Contact copied, Mobile `800×450` Settings; `0` errors): flipped `mpFocusRestored`, `settingsFocusTrapped`, `autoAccelPressed`, `settingsFocusRestored`, `hangarTabsAriaSelected`, `hangarFocusRestored`, and `careerFocusRestored` from `false`/`null` to `true`/`"true"`/`["false","false","false","true"]`; confirmed `reducedMotionTransitionNone: "0s"`, `contactCopyText`, `mobileDpadLitOnHold: true`, `mobileDpadClearedOnRelease: true`.
  - Steady-state performance (`home_perf_bench.mjs after_micro_ix`, muted Edge, RTX 3050):
    - Desktop WebGPU `1280×720` `cinema`: **`144.1 FPS`** (`avgMs: 6.94`, `p95: 7.0`, `max: 8.3`, `0` >33ms/50ms).
    - Mobile WebGL2 `800×450` `portal-fast`: **`144.0 FPS`** (`avgMs: 6.94`, `p95: 7.1`, `max: 10.7`, `0` >33ms/50ms).
  - All 4 `tests/e2e/smoke.mjs` modes (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames`): exit `0`, **`0` GL warnings, `0` console errors, `0` page errors**.
  - Physical phone/tablet hardware and live audio remain untested.

---

## Final Verification & Correction Pass (Career Focus & Hangar Tabs)
- **Career keyboard focus (`src/main.ts`):**
  - Root cause: `renderCareerStages()` `card.onclick` opened `#career-levels-modal` without calling `pushModalFocus(...)`, returning to Stages rebuilt `#career-stage-grid` without refocusing the originating stage card, and `window.requestAnimationFrame(...)` inside `pushModalFocus` caused a brief focus race onto `BODY` (`stage-1` on the first run).
  - Fix: called `pushModalFocus(careerLevelsModal, selCard)` when opening a stage (falling back to `#career-level-play-btn`), added `returnToCareerStages(stageIdToFocus)` (wired to Back, `Escape`, `cresStagesBtn`, and `ccompStagesBtn`) to synchronously refocus the newly rendered `[data-stage-id="${stageIdToFocus}"]` card (falling back to `#career-continue-btn`), and made `pushModalFocus` focus synchronously.
- **Hangar keyboard tabs (`index.html`, `src/main.ts`):**
  - Added initial roving `tabindex="0"` on `#tab-aircraft` and `tabindex="-1"` on `#tab-upgrades`, `#tab-livery`, and `#tab-challenges`.
  - Updated `setHangarTab()` to synchronize roving `tabIndex` with `aria-selected`, added `getHangarTabBtn()` (preserving last active tab focus on reopen), wired `ArrowRight`/`ArrowLeft` (wrapping) and `Home`/`End` via `bindHangarTabKeys` with `preventDefault()`, `stopPropagation()`, `keys.delete(e.code)`, and `audio.playUiClick()`, and preserved mouse/touch clicking.
- **Protection scope:** Zero changes to `src/sim/`, flight physics, steering, mobile joystick, D-pad, afterburner gestures, cinematic routes, progression, or saved settings.
- **Verification:**
  - `npx tsc --noEmit`: `0` errors.
  - `npx vitest run`: **`29/29` files, `130/130` tests passed** (`5.66 s`).
  - `npm run package:portals`: `standalone` **`613.9 KiB`**, `poki` **`614.0 KiB`**, `crazygames` **`614.0 KiB`** (`83` modules); `npm run package:test-unlock`: **`615.2 KiB`**.
  - `final_verify_qa.mjs` (muted Edge vs `dist-test-unlock/`, visually inspected Hangar & mobile Career screenshots, `0` errors):
    - Career `stage-1`, `stage-2`, `stage-3`: `inLevels: true` (`c-10`/`c-20`/`c-30`), `Tab` & `Shift+Tab` trap OK, `Escape` & Back button both restore exact originating stage card, final `Escape` restores `#career-open-btn`.
    - Hangar tabs: `open`, `ArrowRight` ×4 (wrap), `ArrowLeft` (wrap), `Home`, `End`, mouse click `#tab-livery`, and `Escape` restore to `#hangar-open-btn` all kept `focused`, `aria-selected`, `tabIndex === 0`, and visible panel synchronized.
    - Pause → Hangar arrow-key isolation: `0°` heading drift, `0°` bank on resume; `KeyD` turning `+26.9°` and auto-leveling bank `-4.4°`.
    - Mobile WebGL2 touch emulation: `800×450` (`upgSelected: true`, multitouch joystick `+24°` hdg + D-pad `SPD+` throttle `1`, lit & cleared cleanly) and `640×360` (`upgSelected: true`).
  - `reduced_motion_rapid_qa.mjs` (muted Edge, `0` errors): toggling `#reduced-motion-btn` ON set `body.reduced-motion`, `aria-pressed="true"`, and `0s` transitions/animations across buttons, modal, and tabs; 6 zero-delay rapid Career transitions across stages 1–3 and 20 rapid Hangar arrow/Home/End presses stayed synchronized.
  - Steady-state performance (`home_perf_bench.mjs final_verify`, muted Edge, RTX 3050):
    - Desktop WebGPU `1280×720` `cinema`: **`144.1 FPS`** (`avgMs: 6.94`, `p95: 7.0`, `max: 7.2`, `0` >33ms/50ms) — matched `1df393f` (`144.1 FPS`, `max: 8.3`).
    - Mobile WebGL2 `800×450` `portal-fast`: **`144.1 FPS`** (`avgMs: 6.94`, `p95: 7.1`, `max: 7.2`, `0` >33ms/50ms) — matched `1df393f` (`144.0 FPS`, `max: 10.7`).
  - All 4 `tests/e2e/smoke.mjs` modes (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames`): exit `0`, **`0` GL warnings, `0` console errors, `0` page errors**.
  - Physical phone/tablet hardware and live audio remain untested.

---

## Projectile VFX Polish (Tapered Light Streaks & Guided Missile Trails)
- **Root causes identified in baseline screenshots (`projectile-vfx-before`):**
  - Rapid-fire cannon and enemy AA tracers rendered via `ParticlePool.buildInstances()` as unoriented glowing billboard dots (`3.4 m` / `5.2 m` at HDR `3.6–4.2`, far above bloom threshold `1.15–1.85`).
  - In-flight missiles reused the scaled-down AF-22 fighter jet mesh (`jetMeshes[0]`), did not rotate toward velocity (`emsl-*` / turning missiles), and had no cosmetic exhaust trail ribbon.
- **Cosmetic-only implementation (zero changes to `src/sim/`, physics, targeting, collision, damage, firing controls, aircraft geometry, or Phase 1.1 aircraft exhaust flame):**
  - Added `src/render/projectileVfx.ts` (`ProjectileVfxPool`): fixed-capacity, zero-allocation ring buffers (`MAX_MISSILE_TRAILS = 10`, `MAX_MISSILE_SEGMENTS = 44`, `MAX_TRACER_STREAKS = 72`, `PROJECTILE_MAX_VERTS = 3,012` × 32 B ≈ `96 KiB`) emitted in **1 single premultiplied-alpha draw call** with `QualityTier` budgets:
    - `portal-fast`: `36` tracers, `6` missile trails, `18` segments, `detailTier = 0`, `0.78×` streak length.
    - `standard`: `56` tracers, `10` missile trails, `30` segments, `detailTier = 1`.
    - `cinema`: `72` tracers, `10` missile trails, `44` segments, `detailTier = 1`.
  - Guided missiles now render with `buildUnderwingMissileMesh()` (`ordVB`/`ordIB` / `ordGpu`), oriented cosmetically along velocity via `writeMissileRenderQuat()` (unit quaternion, safe vertical/zero-speed guards), scaled (`1.85` AAM / `2.15` AGM / `1.75` enemy), with tightened tail ignition plumes on player missiles (`ent.vfxMeta.z > 0.5` only; enemy red missiles rely on the ribbon's crimson neck).
  - Missile exhaust ribbons use shadowed outer contours + restrained inner cores (`AAM`: cyan-white + slate rim, `AGM`: amber-white + warm charcoal rim, `Enemy`: signal-red + graphite-soot rim) with smooth continuous sin-wave modulation (no stepped noise flicker), teleport jump breaks (`> 260 m`), rollback clears, and orphan fade-out reclamation.
  - Rapid-fire tracers moved out of `ParticlePool` into velocity-aligned, camera-facing tapered streaks (`player`: electric HUD cyan + ice-white tip + dark slate halo; `enemy AA`: signal-red + pale-amber tip + dark charcoal halo) with distance-clamped width and fresh-bolt length clamping so streaks emerge forward from muzzles rather than extending behind the jet tail.
  - Reused `ParticlePool` via `spawnMissileLaunchPuff()` (3 soft dissipating puffs per launch wired to `missile-launch`/`agm-launch` in `src/main.ts`).
  - Added full WebGPU + WebGL2 shader parity (`src/render/shaders/entitiesAndVfx.wgsl`, `src/render/shaders/gl/projectile.{vert,frag}.glsl`, `src/render/shaders/gl/cone.vert.glsl`, `src/render/renderer.ts`, `src/render/webgl2Renderer.ts`).
  - Added `tests/projectile-vfx.test.ts` (6 tests covering tracer dot removal, puff pooling, missile style/scale, quaternion velocity alignment, tier caps, teleport/rollback/orphan cleanup, and fresh-bolt muzzle clamping).
- **Verification:**
  - `npx tsc --noEmit`: `0` errors; `npx vitest run`: **`30/30` files, `136/136` tests passed** (`7.38 s`).
  - `npm run package:portals`: `standalone` **`618.7 KiB`**, `poki` **`618.8 KiB`**, `crazygames` **`618.8 KiB`** (`86` modules, `+4.8 KiB` zip delta); `npm run package:test-unlock`: **`620.0 KiB`**.
  - Edge visual QA (`projectile_vfx_qa.mjs` & `missile_angles_qa.mjs`, muted, `0` errors): inspected WebGPU desktop (`1280×720` `cinema`), WebGL2 desktop (`1280×720` `standard`), and WebGL2 mobile landscape (`800×450` `portal-fast`) across Ocean Strike and Valley Intercept. Confirmed nose-first missile silhouettes, zero-gap rimmed exhaust ribbons over ocean/sun glare/sky/mountains, restrained brightness (zero bloom blowout), and 1:1 WebGPU/WebGL2 parity.
  - Active-combat frame timing (`projectile_vfx_qa.mjs`, muted Edge, RTX 3050, 4 s firing cannon + missiles):
    - Desktop WebGPU `1280×720` `cinema`: `139.1 → 143.4 FPS` (`avg 7.19 → 6.97 ms`, `p95 7.1 → 7.1 ms`, `max 14.0 → 14.0 ms`, `0` >33/50 ms).
    - Desktop WebGL2 `1280×720` `standard`: `144.2 → 144.2 FPS` (`avg 6.93 → 6.93 ms`, `p95 7.1 → 7.1 ms`, `max 7.2 → 7.2 ms`, `0` >33/50 ms).
    - Mobile WebGL2 `800×450` `portal-fast`: `144.2 → 144.1 FPS` (`avg 6.93 → 6.94 ms`, `p95 7.1 → 7.1 ms`, `max 9.1 → 7.7 ms`, `0` >33/50 ms).
  - All 4 `tests/e2e/smoke.mjs` modes (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames`): exit `0`, **`0` GL warnings, `0` console errors, `0` page errors**.
  - Physical phone/tablet hardware and live audio remain untested.

---

## Frozen Home Jet Investigation & Fix (Reduced Motion Notice & Boot Sync)
- **Root causes identified & reproduced:**
  1. **OS `prefers-reduced-motion: reduce` silently froze the Home jet:** This Windows machine has `HKCU:\Control Panel\Desktop\WindowMetrics\MinAnimate = 0`, so real Edge/Chrome reports `prefers-reduced-motion: reduce` (headless Playwright defaults to `no-preference`). `loadGameSettings()` in `src/meta/settings.ts` correctly honors it when `apex_reduced_motion_v1` is unset, holding the jet on a stationary hero pose while wakes/smoke keep animating — with zero on-screen explanation.
  2. **Boot vortex smear & non-synchronous showcase reset:** `boot()` in `src/main.ts` ran `seedVisuals()` before enabling `showcaseMode`, leaving straight-line mission spawn vortex ribbons stretched to the showcase pose on frame 0 (`repro_default_os_t0.png`). `SimulationWorld.resetHomeShowcase()` also skipped copying `position`/`velocity`/`orientation`/`prev*`/`lastShowcaseCamera` when `homeShowcase` already existed (`goHome()`).
  3. **Reduced Motion toggle hygiene & diagnostic bug:** `HomeShowcaseController.step()` left `posePrimed = true` and didn't set `pendingCutBlend = true` when holding the hero pose, `toggleReducedMotion()` didn't clear `vortexPools`, and `getDebugState().reducedMotion` returned hardcoded `false`.
- **Fixes (preserving `src/meta/settings.ts`, OS/saved preferences, gameplay, controls, and cinematic routes):**
  - Added `#home-reduced-motion-note` (`role="status"`, `aria-live="polite"`) in `index.html` and `syncHomeReducedMotionNote()` in `src/main.ts`, shown only when Reduced Motion is ON (and explicitly noting `(system setting)` when active via unset OS preference).
  - Initialized `showcaseMode`/`showcaseReducedMotion`/`resetHomeShowcase()` before `seedVisuals(active)` in `boot()`, skipped vortex prewarm when `showcaseReducedMotion` is ON, removed the redundant late reset, and cleared `vortexPools` on Home Reduced Motion toggles.
  - Updated `SimulationWorld.resetHomeShowcase()` to copy pose + `capturePrevRenderState()` + `lastShowcaseCamera` synchronously whenever `showcaseMode` is active.
  - Updated `HomeShowcaseController` to track `lastReducedMotion` in `getDebugState()` and set `pendingCutBlend = true; posePrimed = false;` inside the `reducedMotion` branch.
  - Added regression test in `tests/home-showcase.test.ts` verifying `getDebugState().reducedMotion`, `ON -> OFF` `cutBlend` resume, and synchronous `resetHomeShowcase()` `prevPos` sync.
- **Verification:**
  - `npx tsc --noEmit`: `0` errors; `npx vitest run`: **`30/30` files, `137/137` tests passed** (`8.14 s`).
  - `npm run package:portals`: `standalone` **`619.0 KiB`**, `poki` **`619.1 KiB`**, `crazygames` **`619.1 KiB`** (`86` modules, `+0.3 KiB` delta); `npm run package:test-unlock`: **`620.3 KiB`**.
  - `verify_home_frozen_fix.mjs` (muted Edge vs `dist-test-unlock/`, `0` errors):
    - Fresh OS `reduce`: notice visible (`"(system setting)"`), `body.reduced-motion: true`, `debugRm: true`, `movedMeters: 0`.
    - Saved preference after toggle OFF + reload (under OS `reduce`): `apex_reduced_motion_v1 = "0"`, notice hidden, `movedAfterReloadMeters: 117.3 m`.
    - Fresh `no-preference`: notice hidden, `movedMetersIn2s: 183.1 m`, frame-0 `home_boot_t0.png` spotless (zero smear).
    - Repeated `ON -> OFF -> ON -> OFF` toggles: `0 m` ON (notice visible) → `100.1 m` / `98.8 m` OFF (notice hidden).
    - Modals (Settings & Hangar): no crash/victory popups.
    - Play & return Home: `showcaseActive: true`, `movedAfterReturnMeters: 161 m`, spotless return frame.
    - Hidden-tab suspend/resume: `0 m` while hidden, `72.4 m` after resume.
    - **2-minute (`123 s`) Reduced Motion OFF soak:** `9,304 m` flown, alt `265–691 m`, max 2 s step `164 m`, 3 routes (`ocean-carrier`, `mountain-pass`, `islands-clouds`), all 5 shots (`wide-scenic`, `rear-tracking`, `side-tracking`, `flyby`, `distant-scenic`), `popupSeen: false`, **`144.2 FPS`** (`avg 6.93 ms`, `p95 7.1 ms`, `max 7.5 ms`, `0` >33ms).
    - Mobile WebGL2 `800×450` `portal-fast`: notice visible cleanly at `y <= 438 / 450`, toggling OFF resumed flight (`119.8 m`).
    - Recorded and visually inspected `home_off_live.mp4` (`18 s`, encoded via local `ffmpeg.exe`) showing continuous banking, wide/distant sweeps, and side-tracking island passes.
  - All 4 `tests/e2e/smoke.mjs` modes (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames`): exit `0`, **`0` GL warnings, `0` console errors, `0` page errors**.
  - Physical phone/tablet hardware and live audio remain untested.

---

## Home Screen Cinematic Camera Polish (Screen-Space Motion & Instant Return Cut)
- **Production & deployment check (pre-fix):**
  - Confirmed live Vercel production deployment `dpl_FhrtW4RHQhL4GcdeWJ8YncafT8yb` (`https://my-apex-fighter.vercel.app`, `state: READY`, `target: production`) matched GitHub `origin/main` commit `7b73082` (`build-vercel.mjs` succeeded in `3 s` with Web Analytics cleanly gated).
- **Root causes identified in 34-second baseline production recording (`dist/`, `home_prod_before_34s.mp4`):**
  1. Even with Reduced Motion OFF, `SharedCameraRig` used rigid frame-rate-dependent per-frame damping (`posAlpha = 0.16`, `rotAlpha = 0.18` at 144 Hz → ~93% locked within `0.10 s`) paired with static shot offsets in `HomeShowcaseController`, welding the jet to one pixel spot during `rear-tracking` (`00:00–00:06`) and `side-tracking` (`00:16–00:26`).
  2. `flyby` planted far ahead (`135–195 m`) in bright sky glare, leaving ~6 s of empty sky (`00:08–00:14`); `distant-scenic` tucked the jet behind `"Apex-Fighter"` (`00:28–00:32`).
  3. Leaving gameplay back to Home did not reset `SharedCameraRig.showcasePrimed` / `lastShowcaseSimTimeSec`, causing a brief empty-ocean camera blend on `goHome()`.
  4. On Windows PCs with `MinAnimate = 0`, unset `prefers-reduced-motion: reduce` still legitimately holds the Reduced Motion hero pose (now clearly explained on Home via `#home-reduced-motion-note`).
- **Fixes (zero changes to gameplay cameras, flight physics, controls, routes, clearance safety, or Reduced Motion behavior):**
  - `src/sim/homeShowcase.ts`: Added smooth shot-progress camera sweeps across `rear-tracking`, `side-tracking` (fore-to-aft overtake), `wide-scenic`, and `distant-scenic`; shortened shot durations (`5.5–7.8 s`, `flyby` `3.4–4.3 s`), tightened `flyby` framing (`96–132 m` lead, `30 m` side, lower lens, abort after `165 m`) so islands/ocean stay behind the pass instead of empty sky glare.
  - `src/render/sceneData.ts`: Switched showcase chase damping to frame-rate-independent exponential smoothing (`1 - Math.exp(-rate * dt)` across 30/60/144 Hz), lifted `wide-scenic`/`distant-scenic` look heights above `"Apex-Fighter"`, and reset `showcasePrimed = false` & `lastShowcaseSimTimeSec = -1` whenever `cameraMode !== 'orbit'`.
- **Verification (real production bundle `dist/`, no test-unlock):**
  - `npx tsc --noEmit`: `0` errors; `npx vitest run`: **`30/30` files, `137/137` tests passed** (`7.89 s`).
  - `npm run package:portals`: `standalone` **`619.2 KiB`**, `poki` **`619.3 KiB`**, `crazygames` **`619.3 KiB`** (`86` modules, `+0.2 KiB` delta); `npm run build:vercel`: `dist-vercel/` PASS.
  - Recorded and visually inspected `home_prod_after_34s.mp4` (`34.2 s`, `157` frames, `0` errors): confirmed natural screen-space motion across `rear-tracking`, crisp diagonal sweeping `side-tracking` (`00:18–00:26`, jet crossing cleanly into upper-right frame), brief `flyby`, clear title readability, mobile WebGL2 `800×450` movement, fresh OS `reduce` notice (`"(system setting)"`), saved `1`/`0` persistence, and instant return-Home cut (`prod_return_fixed_t0.png` at `80 ms`).
  - Steady-state Home FPS (`home_perf_bench.mjs home_cam_fix`, muted Edge, RTX 3050, `865` frames each):
    - Desktop WebGPU `1280×720` `cinema`: **`144.1 FPS`** (`avg 6.94 ms`, `p95 7.1 ms`, `max 7.4 ms`, `0` >33/50 ms) — matched baseline steady-state (`144.1 FPS`, `p95 7.0 ms`).
    - Mobile WebGL2 `800×450` `portal-fast`: **`144.2 FPS`** (`avg 6.94 ms`, `p95 7.1 ms`, `max 7.7 ms`, `0` >33/50 ms) — matched baseline steady-state (`144.1 FPS`, `p95 7.1 ms`).
  - All 4 `tests/e2e/smoke.mjs` modes (`webgpu`, `--webgl2`, `--mock-poki`, `--mock-crazygames`): exit `0`, **`0` GL warnings, `0` console errors, `0` page errors**.
  - Physical phone/tablet hardware and live audio remain untested.
