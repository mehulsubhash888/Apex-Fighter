# Apex-Fighter — Portal Submission Package

Everything needed for submitting **Apex-Fighter** to **Poki** and **CrazyGames** lives here, completely separate from runtime game code (`src/`, `public/`, `dist/`).

> **Status:** Prepared locally. **Nothing** has been uploaded, published, or submitted to Poki or CrazyGames yet.

---

## Folder Contents

| Path | Purpose | Committed to Git? |
| :--- | :--- | :---: |
| `portal-submission/builds/apex-fighter-standalone.zip` | Offline self-hosted / playtest build (`base: './'`, zero SDK calls) | No (`*.zip` gitignored; rebuild via `npm run package:portals`) |
| `portal-submission/builds/apex-fighter-poki.zip` | Poki SDK v2 build (`poki-sdk.js`, relative paths, `~569 KiB`) | No (`*.zip` gitignored; rebuild via `npm run package:portals`) |
| `portal-submission/builds/apex-fighter-crazygames.zip` | CrazyGames SDK v3 build (`crazygames-sdk-v3.js`, relative paths, `~569 KiB`) | No (`*.zip` gitignored; rebuild via `npm run package:portals`) |
| `portal-submission/images/crazygames-landscape-1920x1080.png` | CrazyGames `16:9` cover (real WebGPU M1 screenshot, title only) | Yes |
| `portal-submission/images/crazygames-portrait-800x1200.png` | CrazyGames `2:3` cover (real WebGPU M2 canyon screenshot, title only) | Yes |
| `portal-submission/images/crazygames-square-800x800.png` | CrazyGames `1:1` cover (real WebGPU M3 dusk screenshot, title only) | Yes |
| `portal-submission/images/poki-square-1080x1080.png` | Poki `1:1` icon/thumbnail (real WebGPU M1 screenshot, text-free) | Yes |
| `portal-submission/images/raw-m{1..4}-*.png` | Unedited `1280×720` real gameplay captures of all 4 missions | Yes |
| `portal-submission/STORE_COPY.md` | Ready-to-paste titles, descriptions, feature list, controls & tags | Yes |
| `portal-submission/PREVIEW_PLAN.md` | Video recording shot list (Poki `1:1` muted + CrazyGames `16:9`/`2:3` muted) | Yes |

---

## Pre-Submission Compliance Snapshot

- **Size & file count:** `~569 KiB` zipped (`~1.1 MB` raw, `10` files) — well under Poki's `8 MB` target and CrazyGames' `20 MB` mobile / `50 MB` Basic Launch / `1,500`-file limits.
- **Relative asset paths:** Verified (`base: './'`, zero root `/assets` paths).
- **Standalone isolation:** Zero external SDK or network calls in `apex-fighter-standalone.zip`.
- **Ad-blocker & Basic Launch safety:** Missing/blocked SDK never hangs boot. The optional `DOUBLE PAYOUT` rewarded-ad button automatically hides on `standalone`, CrazyGames Basic Launch (`environment: 'disabled'`), and unavailable/blocked SDKs.
- **Mobile safety:** Landscape touch stick + weapon buttons (`>= 44 px`), adjustable height (`Low`/`Mid`/`High`), simultaneous tablet keyboard support, `-webkit-touch-callout: none`, `overscroll-behavior: none`, context-menu suppression on canvas/controls, and portrait rotate prompt in touch mode.
- **Loading UX:** Lightweight `#boot-loader` progress bar displayed from first byte until the initial frame is ready and dismissed on `loadingFinished()`.
- **No custom fullscreen buttons:** Portal chrome controls fullscreen.
- **Support email:** `support.apexfighter@gmail.com` (`mailto:` + Copy Email).

---

## Rebuild the Upload Zips Anytime

```bash
npm run package:portals
```

This creates all three verified zip files inside `portal-submission/builds/`.

---

## Exact Steps for Owner (When Ready)

### Poki
1. Sign in to **Poki for Developers** (`developers.poki.com`).
2. Create a new game titled **Apex-Fighter** and copy metadata from `STORE_COPY.md`.
3. Upload `portal-submission/builds/apex-fighter-poki.zip`.
4. Open **Poki Inspector** to verify: `init`, `gameLoadingFinished`, `gameplayStart`, `gameplayStop`, `commercialBreak`, `rewardedBreak`, ad-blocker behavior, and mobile layout.
5. Upload `images/poki-square-1080x1080.png` (and record the muted `4–6 s` `1:1` video clip per `PREVIEW_PLAN.md` on a real GPU machine).
6. Submit for Poki review after physical phone + friend playtest checks pass.

### CrazyGames
1. Sign in to the **CrazyGames Developer Portal** (`developer.crazygames.com`).
2. Create a new HTML5 game titled **Apex-Fighter**, select **Landscape** orientation, and paste metadata from `STORE_COPY.md`.
3. Upload `portal-submission/builds/apex-fighter-crazygames.zip`.
4. Upload the 3 cover images:
   - Landscape (`16:9`): `images/crazygames-landscape-1920x1080.png`
   - Portrait (`2:3`): `images/crazygames-portrait-800x1200.png`
   - Square (`1:1`): `images/crazygames-square-800x800.png`
5. Record & upload the muted `14–16 s` preview videos (`16:9` and `2:3` `1080p`, `< 50 MB`) using `PREVIEW_PLAN.md`.
6. Submit for **Basic Launch** first (the game automatically hides rewarded ad buttons while `environment === 'disabled'`), then advance to **Full Launch** once CrazyGames QA approves metrics.
