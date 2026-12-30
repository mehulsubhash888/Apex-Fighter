# Apex-Fighter — Playtest Guide & Volunteer Checklist

Use this guide to run a real playtest with **5–10 volunteer testers** across everyday laptops and phones before submitting to Poki or CrazyGames.

> **Honest status:** Zero volunteer playtests have been collected yet. Never invent feedback, player counts, or FPS numbers.

---

## 1. How to Share a Playable Test Build Safely

Pick whichever free option is easiest for you (never share your source code secrets or paid keys — the standalone build has **none**):

1. **Same Wi-Fi / home test (fastest):**
   - Run `npm run dev -- --host` in `D:\Game` and share the local `http://192.168.x.x:5173/` address printed in the terminal with phones/laptops on the same Wi-Fi.
2. **Send a zip (`apex-fighter-standalone.zip`):**
   - Run `npm run package:portals` and share `portal-submission/builds/apex-fighter-standalone.zip`.
   - Note: opening `index.html` directly via `file://` restricts ES modules/Workers in modern browsers; tell desktop testers to use a tiny local server (`npx serve .` or VS Code Live Server) inside the unzipped folder.
3. **Private preview link (best for 5–10 remote testers):**
   - Upload **only** the `dist/` folder (built via `npm run build`, zero portal SDKs, zero analytics) to a free static host such as **GitHub Pages**, **Cloudflare Pages**, or **Netlify Drop** with an unlisted/preview URL.
   - Wait to add any ad SDK until you upload to Poki Inspector or CrazyGames QA.

*Safety note:* `dist/` makes zero external network requests, collects zero personal info, and keeps saved progress strictly inside each tester's browser `localStorage`.

---

## 2. Volunteer Tester Checklist (5–10 Testers)

Aim for a mix of devices: at least **2 laptops** (integrated GPU / Chromebook if possible), **1 gaming PC**, **2 Android phones**, and **1–2 iPhone/iPad Safari** testers.

Give each tester these **6 simple actions** without coaching them:

| # | Task | Pass / Issue? |
| :-: | :--- | :---: |
| 1 | Open the link — does the loading bar finish quickly and feel clear? | ☐ Pass ☐ Issue |
| 2 | Tap **LAUNCH SORTIE** — do you immediately understand what to do? | ☐ Pass ☐ Issue |
| 3 | Complete or skip the green paused tutorial (try clicking/tapping `NEXT` and pressing keys). | ☐ Pass ☐ Issue |
| 4 | Fly for ~2 minutes in **M1: Ocean Strike** (try turning, climbing, speeding up/down, cannon, missiles, flares). | ☐ Pass ☐ Issue |
| 5 | Open **Settings** — try Audio Volume, **Text Size: Large**, and (on phone) **Touch Height**. | ☐ Pass ☐ Issue |
| 6 | Open **Contact Us** — verify it displays `support.apexfighter@gmail.com` and **Copy Email** works. | ☐ Pass ☐ Issue |

---

## 3. Short Feedback Questionnaire (Copy & Send)

1. **Device & browser:** *(e.g., Windows Edge, Android Chrome, iPhone Safari)*
2. **Smoothness:** Did it feel smooth, or did it stutter/freeze? *(If it stuttered, when — loading, flying low, turning, explosions, or switching missions?)*
3. **First 30 seconds:** Was the goal obvious right away?
4. **Confusing controls:** Did any key or touch button feel awkward, hard to reach, or stuck?
5. **Enjoyment:** What was the most fun moment? What felt boring or frustrating?
6. **Readability:** Was any text, target marker, warning, or button hard to read on your screen?
7. **Would you play again?** *(Yes / Maybe / No — and one sentence why!)*
8. **Stopping point:** At what point did you feel like stopping?

---

## 4. Tracking Responses (Simple Template)

Keep a small local note (do **not** commit tester names or emails to public GitHub):

| Tester # | Device / Browser | Smooth? | Confusing Control? | Would Play Again? | Top Fix Needed |
| :-: | :--- | :---: | :--- | :---: | :--- |
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |
| 4 | | | | | |
| 5 | | | | | |

Fix the **top 2–3 repeated issues** before recording final videos or uploading to Poki and CrazyGames.
