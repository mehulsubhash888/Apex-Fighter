# Apex-Fighter — Playtest Guide & Volunteer Checklist

Use this guide to test **Apex-Fighter** on real phones, tablets, and laptops before submitting to Poki or CrazyGames.

> **Honest status:** Zero physical phone playtests or friend volunteer responses have been collected yet. Edge touch emulation checks layout and button wiring only—it does **not** prove smoothness, heat, battery, audio, or touch comfort on real phones.

---

## 1. Where the Builds Are

| Build | Folder / Zip | Career Stages | Portal SDKs / Ads | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Release Standalone** | `dist/` · `portal-submission/builds/apex-fighter-standalone.zip` | **Locked normally** (starts at Lv 1/60) | None (zero external calls) | Normal player experience / progression test |
| **Test-Only (All Unlocked)** | `dist-test-unlock/` · `portal-submission/builds/apex-fighter-test-unlock.zip` | **All 6 stages / 60 levels unlocked** (`TEST BUILD` badge) | None (zero external calls) | Quick testing of all 6 maps, departures & bosses |
| **Poki Release** | `dist-poki/` · `portal-submission/builds/apex-fighter-poki.zip` | **Locked normally** | Poki SDK v2 | Poki submission only *(no test code)* |
| **CrazyGames Release** | `dist-crazygames/` · `portal-submission/builds/apex-fighter-crazygames.zip` | **Locked normally** | CrazyGames SDK v3 | CrazyGames submission only *(no test code)* |

Rebuild them anytime:

```bash
npm run package:portals
npm run package:test-unlock
```

*Save safety:* The test-only build saves under its own browser key (`apex_fighter_career_test_v1`), so it never overwrites normal Career progress (`apex_fighter_career_v1`).

---

## 2. Opening All 6 Stages on Your Own Phone (Same Wi-Fi, Free, No Upload)

> **Important:** Double-clicking `index.html` from a folder (`file://`) blocks modern browser game scripts. Always open the game through an `http://` or `https://` link.

1. Keep your laptop and phone on the **same Wi-Fi**.
2. In `D:\Game`, run:
   ```bash
   npx vite preview --outDir dist-test-unlock --host
   ```
3. Look at the **Network:** address printed in the terminal (for example `http://192.168.1.24:4173/`).
4. Open that address in **Chrome** (Android) or **Safari** (iPhone/iPad) and **turn your phone sideways (landscape)**.
5. Tap **`CAREER · TEST (ALL 60)`** on the title screen. You will see **`TEST BUILD · ALL 6 UNLOCKED`** and can tap any of the 6 stages and any level (`1`–`60`) right away.
6. When finished, press `Ctrl+C` in the terminal to stop sharing. *(If Windows Firewall asks, allow Node.js on Private networks only.)*

---

## 3. Sharing With 5–10 Friends Through a Playable Link

Nothing has been uploaded or deployed externally yet. When you approve a host, upload **`dist-test-unlock/`** (so friends can inspect all 6 maps) or **`dist/`** (to test normal progression from Level 1):

| Hosting Option | Cost | Is the Link Public? | Best For |
| :--- | :--- | :--- | :--- |
| **Netlify Drop** (`app.netlify.com/drop`) | **$0** (free tier; free account optional/needed to keep link active) | **Unlisted random URL** (not listed in search engines, but anyone with the link can open it) | Fastest drag-and-drop link for 5–10 friends |
| **Cloudflare Pages** | **$0** (free tier, unlimited static bandwidth) | **Unlisted `*.pages.dev` URL** (anyone with the link can open it) | Fast global CDN and easy updates |
| **GitHub Pages** | **$0** (free for public repos) | **Public URL** *(note: keep test builds separate so normal players don't confuse it with the real game)* | Long-lived test link if you already use GitHub |
| **Local Wi-Fi (`vite preview --host`)** | **$0** | **Private home Wi-Fi only** (stops when your laptop sleeps) | Testing on your own phone/tablet |
| **Send zip directly** | **$0** | **Private** | Technical laptop friends (`unzip` → `npx serve .`) |

*Privacy note:* Neither `dist/` nor `dist-test-unlock/` sends analytics, collects personal info, or makes external network calls. Progress stays strictly inside each tester's own browser.

---

## 4. Controls Quick Reference

- **First Launch Tutorial:** New players start straight in the paused, dimmed 5-step green tutorial (`SKIP` is hidden until completed once; tap `KB → TOUCH` inside the banner anytime on hybrid devices). Returning players go straight to the Title screen and can replay (skippable) via **Settings → Replay Tutorial**.
- **Stage Departures (Lv 1, 11, 21, 31, 41, 51):** Every stage starts completely stationary (`0 kph`) on a grounded runway or the Stage 4 carrier deck. Hold `SPEED +` / `Shift` to accelerate, then pull up at `V1` to lift off (`Skip Intro` appears on repeat attempts after completing that departure once).
- **Phone / Tablet (Landscape):** Touch and drag anywhere in the lower-left **`STEER`** zone — the **Floating Joystick** spawns right under your thumb and vanishes when you lift (release to auto-level straight). Bottom-right `SPEED +` / `SPEED −` changes speed · right buttons fire `AAM`, `ASM`, and hold `30mm` · left button pops `FLR` flares · top-left switches `CAM` or pauses `||`. Open **Settings** to switch **Steering** (`FLOATING` / `FIXED`), **Layout** (`RIGHT-HAND` / `LEFT-HAND` mirror), **Text Size** (`NORMAL` / `LARGE`), **Touch Height** (`LOW` / `MID` / `HIGH`), **Steering Sensitivity**, or `INPUT: TOUCH / KEYBOARD`.
- **Laptop / Desktop:** `W`/`↑` climb · `S`/`↓` dive · `A`/`D`/`←`/`→` turn · `Shift`/`+` faster · `Ctrl`/`−` slower · `F` afterburner toggle · `Space` 30 mm cannon · `J` AAM · `K` ASM · `X` flares · `C` camera · `P`/`Esc` pause · `R` retry.

---

## 5. Edge Emulation vs. Real Physical Phone Checks

| Check Area | Checked in Edge Emulation? | Still Requires Real Phone Testing |
| :--- | :---: | :--- |
| Layout fits `800×450` landscape with readable text | Yes (automated) | Check notch / rounded corners / browser URL bar |
| All 6 maps, departures & boss HUD render | Yes (automated) | Check real GPU smoothness, FPS & thermal throttling |
| Pointer events fire & release without stuck buttons | Yes (mouse/touch emulation) | Check real thumb reach, multi-touch (steer + shoot + speed) |
| Sound effects, volume, mute & afterburner audio | **No** (always muted in CI) | Test speaker/headphone volume, harshness & mute toggle |
| Portrait rotate-to-landscape guard | Checked in desktop resize | Test physical phone auto-rotate & Safari bar behavior |

### Physical Phone Test Checklist (Copy & Fill In)

> Edge touch emulation cannot prove real thumb comfort, multitouch reliability, browser bar shifts, heat, or battery drain. Check every row below on at least one real Android phone (Chrome) and one iPhone/iPad (Safari) if available.

| # | Check | Pass / Issue? | Notes |
| :-: | :--- | :---: | :--- |
| 1 | **Loading:** Loading bar finishes quickly with no blank/black screen | ☐ Pass ☐ Issue | |
| 2 | **Thumb reach:** Floating `STEER` zone, `SPEED +/−`, `AAM`, `ASM`, `30mm`, and `FLR` sit comfortably under both thumbs without stretching | ☐ Pass ☐ Issue | |
| 3 | **Steering precision:** Small drags make gentle turns; large drags turn hard; diagonals feel natural; lifting immediately levels straight | ☐ Pass ☐ Issue | |
| 4 | **Accidental taps:** Tapping weapons or `FLR` never spawns the joystick; dragging the joystick never triggers buttons or pulls to refresh | ☐ Pass ☐ Issue | |
| 5 | **Multitouch comfort:** Steer with one thumb while holding `SPEED +` or `30mm` or tapping `AAM`/`FLR` with the other thumb — no stuck inputs | ☐ Pass ☐ Issue | |
| 6 | **Notches & browser bars:** No button, HUD counter, or joystick hint is hidden behind camera cutouts, home indicator bars, or collapsing URL bars | ☐ Pass ☐ Issue | |
| 7 | **Smoothness after several minutes:** Play 5+ continuous minutes across maps and check for stuttering or dropped frames | ☐ Pass ☐ Issue | |
| 8 | **Battery & heat:** Note whether the phone stays comfortably warm vs hot and if brightness/FPS drops after 5–10 minutes | ☐ Pass ☐ Issue | |
| 9 | **Clarity without help:** Can a first-time player understand where to touch, how to fly, and how to use `Floating` vs `Fixed` / `Left-Hand` without verbal coaching? | ☐ Pass ☐ Issue | |
| 10 | **Sound & interruptions:** Comfortable volume, mute works, incoming calls / app switch / screen lock pause cleanly with zero stuck touch controls | ☐ Pass ☐ Issue | |
| 11 | **Scenery & departures:** All 6 maps look distinct (`Coastal`, `Archipelago`, `Himalayan`, `Carrier`, `Storm`, `Frontier`) and departures feel clear | ☐ Pass ☐ Issue | |
| 12 | **Enjoyment:** First 30 s are clear and flying feels fun enough to play another level | ☐ Pass ☐ Issue | |

---

## 6. Short Feedback Questionnaire (5–10 Testers)

1. **Device & browser:** *(e.g., Redmi Note 12 Chrome, iPhone 14 Safari, Windows Edge)*
2. **Smoothness:** Did it stutter anywhere (loading, flying low, turning, explosions, switching stages)?
3. **Loading:** How fast did the game open on Wi-Fi or mobile data?
4. **Touch controls:** Could you steer and shoot comfortably? Did any button feel stuck or out of reach?
5. **Sound:** Did engine, weapon, and warning sounds feel good or too loud?
6. **Scenery:** Which stage looked best? Which stage looked plain, dark, or hard to see?
7. **Enjoyment:** What was most fun? When did you want to stop? Would you play again?

---

## 7. Private Response Tracker (Keep Locally)

Do **not** commit real tester names or emails to GitHub.

| Tester # | Device / Browser | Smooth? | Multi-Touch OK? | Sound OK? | Favorite Stage | Top Fix Needed |
| :-: | :--- | :---: | :---: | :---: | :--- | :--- |
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |
| 4 | | | | | | |
| 5 | | | | | | |

Fix the top 2–3 repeated issues before recording final trailers or submitting to Poki and CrazyGames.
