# Apex-Fighter — Playtest Guide & Volunteer Checklist

Use this guide to run a real playtest with **5–10 volunteer testers** across everyday phones and laptops before submitting to Poki or CrazyGames.

> **Honest status:** Zero volunteer playtests have been collected yet. Do not invent feedback, player counts, or FPS numbers.

---

## 1. Where the Standalone Test Build Is

Run this command anytime to refresh all builds cleanly:

```bash
npm run package:portals
```

- **Standalone test zip (zero ads, zero tracking, zero external requests):**
  `portal-submission/builds/apex-fighter-standalone.zip` (`~568.5 KiB` zip, `10` files)
- **Unzipped folder ready to host:**
  `dist/` (exact contents of the standalone zip)

---

## 2. Easiest Ways to Share It With 5–10 Friends

> **Important:** Modern browsers block module scripts and workers when someone double-clicks `index.html` from a folder (`file://`). Always open the game through an `http://` or `https://` link.

| Option | Best For | Account Needed? | Simple Steps |
| :--- | :--- | :---: | :--- |
| **A. Netlify Drop (easiest link)** | Friends outside your home (phones + laptops) | Optional free account | Drag and drop the **`dist/`** folder onto `app.netlify.com/drop` and share the HTTPS link it gives you. *(Wait to deploy until you approve.)* |
| **B. Cloudflare Pages / GitHub Pages** | Keeping a stable free test link | Free account | Upload **`dist/`** (or enable Pages on a deploy folder) for a fast HTTPS preview link. *(Nothing has been deployed yet.)* |
| **C. Same Wi-Fi at home (zero upload)** | Testing on your own phone/tablet | **No** | In `D:\Game`, run `npm run dev -- --host` and open the `http://192.168.x.x:5173/` link shown in the terminal on your phone or another laptop on the same Wi-Fi. |
| **D. Send the zip to a technical friend** | Offline laptop testers | **No** | Send `portal-submission/builds/apex-fighter-standalone.zip`, unzip it, run `npx serve .` inside the folder, and open the printed `localhost` URL. |

*Privacy note:* The standalone build makes zero external network calls, collects zero personal info, and saves progress only inside each tester's own browser.

---

## 3. Simple Instructions for Testers

### On a Phone or Tablet (Android Chrome / iPhone Safari)
1. Open the test link in **Chrome** (Android) or **Safari** (iPhone/iPad).
2. **Turn your phone sideways (landscape).** *(If held upright, the game shows a Rotate prompt.)*
3. Wait for the loading bar to finish, then tap **LAUNCH SORTIE**.
4. Tap through or **SKIP** the green paused tutorial.
5. **Left thumbstick** steers the jet · **bottom-right `SPEED +` / `SPEED −`** controls speed · **right buttons** fire `AAM`, `ASM`, and `30mm` · **left button** pops `FLR` flares · **top-left** switches `CAM` or pauses `||`.
6. Optional: open **Settings** to change volume, **Text Size**, or **Touch Height (`Low / Mid / High`)**.

### On a Laptop or Desktop (Chrome / Edge / Firefox / Safari)
1. Open the test link in your browser (resize to normal full window or a smaller `800×450` window to check readability).
2. Click **QUICK PLAY** (M1–M4) or **CAREER · LV 1/60** (6 stages, 60 levels).
3. Click the green tutorial panel (or press `Enter` / `→`) to step through each tip, or click **SKIP**.
4. **Controls:** `W`/`↑` climb · `S`/`↓` dive · `A`/`D`/`←`/`→` turn · `Shift`/`+` faster · `Ctrl`/`−` slower · `F` afterburner toggle · `Space` 30 mm cannon · `J` air missile · `K` strike missile · `X` flares · `C` camera · `P`/`Esc` pause · `R` retry.
5. Play **M1: Ocean Strike** (try aiming at the ships and offshore oil rigs!), and if you unlock **M2**, try the sunset canyon gates too.

---

## 4. Volunteer Tester Checklist (5–10 Testers)

Try to include at least **2 regular laptops**, **1 gaming PC**, **2 Android phones**, and **1–2 iPhone/iPad Safari** testers.

| # | Quick Check | Pass / Issue? |
| :-: | :--- | :---: |
| 1 | Loading bar finishes smoothly with no blank screen | ☐ Pass ☐ Issue |
| 2 | First 30 seconds after **QUICK PLAY** or **CAREER MODE** feel clear | ☐ Pass ☐ Issue |
| 3 | Paused green tutorial works (`NEXT`, `SKIP`, and keys don't fire while paused) | ☐ Pass ☐ Issue |
| 4 | Both offshore oil rigs in M1 sit cleanly in open water | ☐ Pass ☐ Issue |
| 5 | In **Career Mode**, Stage 1 Lv 1 (**Seaside Takeoff**) departure works, and replaying shows **Skip Intro** | ☐ Pass ☐ Issue |
| 6 | Stage 1 completion unlocks Stage 2 (and Quick Play progress stays separate) | ☐ Pass ☐ Issue |
| 5 | Flying, shooting, crashing, retry & results screen feel responsive | ☐ Pass ☐ Issue |
| 6 | **Settings** changes save after refresh (`AUTO-ACCEL` starts **OFF** for new players) | ☐ Pass ☐ Issue |
| 7 | **Contact Us** shows only `support.apexfighter@gmail.com` and **Copy Email** works | ☐ Pass ☐ Issue |

---

## 5. Short Feedback Questionnaire (Copy & Send)

1. **Device & browser:** *(e.g., Windows Edge, Android Chrome, iPhone Safari)*
2. **Smoothness:** Did the game feel smooth the whole time, or did it stutter or freeze? *(When — loading, flying low, turning, explosions, or switching missions?)*
3. **First 30 seconds:** Did you understand what to do right away?
4. **Confusing controls:** Did any key or touch button feel confusing, awkward, hard to reach, or stuck?
5. **Enjoyment:** What was the most fun moment? What felt boring or frustrating?
6. **Readability:** Was any text, marker, warning, or button hard to read on your screen?
7. **Would you play again / continue Career?** *(Did Stage 1 make you want to unlock Stage 2 toward Level 60? Yes / Maybe / No — why?)*
8. **Stopping point:** When did you feel like stopping?

---

## 6. Private Response Tracker (Keep Locally)

Do **not** commit real tester names or emails to GitHub.

| Tester # | Device / Browser | Smooth? | Confusing Control? | Would Play Again? | Top Fix Needed |
| :-: | :--- | :---: | :--- | :---: | :--- |
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |
| 4 | | | | | |
| 5 | | | | | |

Fix the top 2–3 repeated issues before recording preview videos or submitting to Poki and CrazyGames.
