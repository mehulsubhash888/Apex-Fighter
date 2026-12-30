# Apex-Fighter — Career Mode 60-Level Catalog

Generated directly from `src/career/careerCatalog.ts` (**6 stages × 10 levels = 60 playable levels**).

## Difficulty Progression Rule

- **Within each stage:** Level 1 opens accessibly, rising smoothly across Levels 2–9 toward the Level 10 Boss Finale.
- **Across stages:** Stage `N+1` Level 1 starts near Stage `N` Level 8–9 difficulty and below the previous boss peak so players adapt cleanly to the new environment.

## Pilot Ranks (Stars Earned: 0–180 ★)

| Rank | Min Stars | Reward Note |
| :--- | :---: | :--- |
| Flight Cadet | 0★ | Standard livery equipped |
| Coastal Wingman | 15★ | Pacific Blue cosmetic unlocked |
| Archipelago Pilot | 35★ | Stage badge upgraded |
| Alpine Officer | 60★ | Sunset Ace cosmetic unlocked |
| Fleet Squadron Lead | 95★ | Arctic Stealth cosmetic unlocked |
| Storm Ace | 135★ | Crimson Wing cosmetic unlocked |
| Apex Legend | 170★ | Final Career Legend Emblem |

## Stage 1 — Coastal Flight Academy (Levels 1–10)

- **Departure (Lv 1):** Seaside Runway (~11.5 s, Skip Intro on repeat)
- **Boss (Lv 10):** IRON GULL
- **Atmosphere:** `coast` biome · 14.6h · turbidity 2 · humidity 0.48
- **Summary:** Clear coastal skies, seaside cliffs, friendly navigation, and your first boss patrol.

| Lv | ID | Name | Activity | Diff | Objective | What Makes It Different | Bonus Goal | First-Time Reward |
| :-: | :-: | :--- | :--- | :-: | :--- | :--- | :--- | :-: |
| 1 | c-01 | Seaside Takeoff | departure | 1.00 | Complete takeoff & fly through 3 coastal gates | Introduces the playable seaside departure sequence and gentle climb-out | Finish with ≥85% hull | 120 CR |
| 2 | c-02 | Lighthouse Loop | gates | 1.21 | Fly through all 4 coastal loop gates | Adds smooth turning gates after straight departure flight | Clear in under 65 s | 138 CR |
| 3 | c-03 | Harbor Recon | exploration | 1.42 | Clear 3 gates & disable 1 harbor target | Introduces your first stationary coastal target alongside gates | Accuracy ≥50% | 156 CR |
| 4 | c-04 | Cliffside Breeze | timed-route | 1.63 | Clear 5 cliff gates before time runs out | Adds a fair countdown clock for your first timed route | Keep ≥20 s remaining | 174 CR |
| 5 | c-05 | Breakwater Patrol | intercept | 1.84 | Down 2 coastal patrol drones | Introduces moving airborne drone targets with gentle pacing | Finish with ≥80% hull | 192 CR |
| 6 | c-06 | Oil Platform Check | strike | 2.05 | Destroy 2 offshore targets | Combines cannon & strike missile (ASM) attacks on naval targets | Use no more than 2 ASMs | 210 CR |
| 7 | c-07 | Precision Ring Run | precision | 2.26 | Thread all 6 precision rings | Tightens gate radius to build smooth rudder/roll control | No hull damage taken | 228 CR |
| 8 | c-08 | Cadet Endurance | endurance | 2.47 | Stay airborne 55 s & down 1 escort | First endurance hold test combining dodging and speed control | Finish with ≥75% hull | 246 CR |
| 9 | c-09 | Bay Graduation | mixed | 2.68 | Clear 4 gates & 2 offshore targets | Combines gates, targets, and drones together before the boss | Clear in under 95 s | 264 CR |
| 10 | c-10 | Boss: Iron Gull | boss (3p) | 3.15 | Defeat S-01 IRON GULL (3 phases) | Stage finale boss encounter with phase transitions and escort | Finish with ≥65% hull | 650 CR |

## Stage 2 — Tropical Archipelago (Levels 11–20)

- **Departure (Lv 11):** Island Airfield (~11.5 s, Skip Intro on repeat)
- **Boss (Lv 20):** REEF VIPER
- **Atmosphere:** `archipelago` biome · 15.15h · turbidity 2.6 · humidity 0.72
- **Summary:** Turquoise lagoons, winding island passages, offshore rigs, and tighter timed loops.

| Lv | ID | Name | Activity | Diff | Objective | What Makes It Different | Bonus Goal | First-Time Reward |
| :-: | :-: | :--- | :--- | :-: | :--- | :--- | :--- | :-: |
| 11 | c-11 | Lagoon Lift-Off | departure | 2.35 | Complete island departure & clear 4 gates | New island airfield departure starting near Stage 1 Lv 8–9 pace | Finish with ≥80% hull | 155 CR |
| 12 | c-12 | Coral Atoll Weave | gates | 2.56 | Navigate all 5 atoll gates | Introduces alternating left-right island slalom turns | Clear in under 68 s | 173 CR |
| 13 | c-13 | Cove Scout | exploration | 2.77 | Clear 4 gates & destroy 2 targets | Adds two-target surface strikes inside winding lagoon lanes | Accuracy ≥50% | 191 CR |
| 14 | c-14 | Tradewind Sprint | timed-route | 2.98 | Complete 6 lagoon gates before timeout | Faster timed course adding gentle ocean breeze sway | Keep ≥20 s remaining | 209 CR |
| 15 | c-15 | Skiff Raiders | intercept | 3.19 | Down 3 island raider drones | Steps up aerial combat from 2 to 3 coordinated fighters | Finish with ≥75% hull | 227 CR |
| 16 | c-16 | Rig Clearing | strike | 3.40 | Sink 3 archipelago fleet targets | Expands offshore strike objectives across wider bay spacing | Finish with ≥70% hull | 245 CR |
| 17 | c-17 | Archway Precision | precision | 3.61 | Thread all 6 island rings | Rewards smooth altitude hold over uneven island terrain | Finish with ≥85% hull | 263 CR |
| 18 | c-18 | Monsoon Watch | endurance | 3.82 | Survive 65 s & down 2 raiders | Longer endurance window testing flare timing and energy | Finish with ≥70% hull | 281 CR |
| 19 | c-19 | Archipelago Gauntlet | mixed | 4.03 | Clear 5 gates & 3 naval targets | Full multi-objective island run preparing for Reef Viper | Clear in under 110 s | 299 CR |
| 20 | c-20 | Boss: Reef Viper | boss (3p) | 4.50 | Defeat S-02 REEF VIPER (3 phases) | Faster missile-heavy boss encounter introducing flare defense | Finish with ≥60% hull | 800 CR |

## Stage 3 — Himalayan Passage (Levels 21–30)

- **Departure (Lv 21):** Mountain Runway (~11.5 s, Skip Intro on repeat)
- **Boss (Lv 30):** SUMMIT CONDOR
- **Atmosphere:** `himalaya` biome · 16h · turbidity 2.1 · humidity 0.42
- **Summary:** Towering snow ridges, high mountain valleys, readable pass gates, and ridge patrol aces.

| Lv | ID | Name | Activity | Diff | Objective | What Makes It Different | Bonus Goal | First-Time Reward |
| :-: | :-: | :--- | :--- | :-: | :--- | :--- | :--- | :-: |
| 21 | c-21 | Alpine Rollout | departure | 3.70 | Complete mountain departure & clear 4 gates | First mountain departure among tall snow-capped canyon peaks | Finish with ≥80% hull | 190 CR |
| 22 | c-22 | Snowline Corridor | gates | 3.91 | Pass through all 5 snowline gates | Introduces steeper climbing angles with wide beginner room | Clear in under 66 s | 208 CR |
| 23 | c-23 | Glacier Outpost | exploration | 4.12 | Clear 4 gates & strike 2 base sites | First high-valley surface strike near terrain slopes | Accuracy ≥50% | 226 CR |
| 24 | c-24 | Thin-Air Sprint | timed-route | 4.33 | Clear 6 pass gates before timeout | Timed canyon run teaching crisp turn anticipation | Keep ≥20 s remaining | 244 CR |
| 25 | c-25 | Ridge Intercept | intercept | 4.54 | Down 3 ridge patrol jets | Air combat now unfolds between towering mountain walls | Finish with ≥75% hull | 262 CR |
| 26 | c-26 | Base Suppression | strike | 4.75 | Destroy 3 mountain base sites | High-value canyon ground strike demanding dive pull-ups | Finish with ≥70% hull | 280 CR |
| 27 | c-27 | Needle Pass | precision | 4.96 | Thread all 7 summit rings | Adds a 7th precision gate with narrower margin for error | Finish with ≥80% hull | 298 CR |
| 28 | c-28 | Frost Endurance | endurance | 5.17 | Survive 70 s & down 2 jets | Tests stall awareness and climb management while evading | Finish with ≥70% hull | 316 CR |
| 29 | c-29 | Summit Approach | mixed | 5.38 | Clear 6 gates & 2 base sites | Full mountain strike combining every alpine flight skill | Clear in under 112 s | 334 CR |
| 30 | c-30 | Boss: Summit Condor | boss (3p) | 5.85 | Defeat S-03 SUMMIT CONDOR (3 phases) | High-altitude boss featuring steeper dive-and-climb duels | Finish with ≥60% hull | 950 CR |

## Stage 4 — Ocean Carrier Zone (Levels 31–40)

- **Departure (Lv 31):** Carrier Deck Launch (~11.5 s, Skip Intro on repeat)
- **Boss (Lv 40):** AEGIS TITAN
- **Atmosphere:** `carrier` biome · 16.45h · turbidity 3.2 · humidity 0.68
- **Summary:** Open sea fleet formations, dramatic carrier launch, armored escorts, and sea command boss.

| Lv | ID | Name | Activity | Diff | Objective | What Makes It Different | Bonus Goal | First-Time Reward |
| :-: | :-: | :--- | :--- | :-: | :--- | :--- | :--- | :-: |
| 31 | c-31 | Deck Launch | departure | 5.05 | Complete carrier launch & clear 4 fleet gates | Unique carrier departure starting at Stage 3 Lv 8–9 challenge | Finish with ≥80% hull | 225 CR |
| 32 | c-32 | Outer Screen | gates | 5.26 | Fly through all 5 fleet screen gates | Adds maneuvering around moving ships and AA flak arcs | Clear in under 65 s | 243 CR |
| 33 | c-33 | Destroyer Sweep | exploration | 5.47 | Clear 4 gates & sink 3 targets | Wider sea-zone recon with active flak resistance | Accuracy ≥50% | 261 CR |
| 34 | c-34 | Flak Corridor | timed-route | 5.68 | Clear 6 wake gates before timeout | Fast timed pass right across defensive naval lanes | Keep ≥18 s remaining | 279 CR |
| 35 | c-35 | CAP Interception | intercept | 5.89 | Down 4 fleet CAP fighters | Raises dogfight count to 4 simultaneous airborne jets | Finish with ≥70% hull | 297 CR |
| 36 | c-36 | Carrier Strike | strike | 6.10 | Sink 4 naval fleet targets | Larger armada target list demanding smart ASM pacing | Finish with ≥65% hull | 315 CR |
| 37 | c-37 | Deck Skim Rings | precision | 6.31 | Thread all 7 low-sea rings | Tests safe low-level flight above waves without splashing down | Finish with ≥80% hull | 333 CR |
| 38 | c-38 | Blue-Water Hold | endurance | 6.52 | Survive 75 s & down 2 fighters | Longer maritime endurance pushing flare & G-load control | Finish with ≥65% hull | 351 CR |
| 39 | c-39 | Armada Breach | mixed | 6.73 | Clear 5 gates & 4 fleet targets | Complete carrier battle dress rehearsal before Aegis Titan | Clear in under 125 s | 369 CR |
| 40 | c-40 | Boss: Aegis Titan | boss (3p) | 7.20 | Defeat S-04 AEGIS TITAN (3 phases) | Armada flagship boss combining air escorts with surface flak | Finish with ≥55% hull | 1100 CR |

## Stage 5 — Storm Highlands (Levels 41–50)

- **Departure (Lv 41):** Storm Climb Departure (~11.5 s, Skip Intro on repeat)
- **Boss (Lv 50):** TEMPEST SPECTRE
- **Atmosphere:** `storm` biome · 17.28h · turbidity 5.4 · humidity 0.94
- **Summary:** Dramatic cloud cover, shifting highland crosswinds, fair visibility cues, and storm boss.

| Lv | ID | Name | Activity | Diff | Objective | What Makes It Different | Bonus Goal | First-Time Reward |
| :-: | :-: | :--- | :--- | :-: | :--- | :--- | :--- | :-: |
| 41 | c-41 | Storm Break | departure | 6.40 | Complete storm climb & clear 4 gates | Introduces gentle storm crosswinds at Stage 4 Lv 8–9 challenge | Finish with ≥75% hull | 260 CR |
| 42 | c-42 | Crosswind Run | gates | 6.61 | Clear all 6 crosswind gates | First gate course where light lateral drift rewards steady trim | Clear in under 72 s | 278 CR |
| 43 | c-43 | Squall Outpost | exploration | 6.82 | Clear 5 gates & strike 2 sites | Dense haze makes radar and lock-diamond reading essential | Accuracy ≥50% | 296 CR |
| 44 | c-44 | Gale Dash | timed-route | 7.03 | Clear 7 gale gates before timeout | Tightens timed highland checkpoints under steady wind gusts | Keep ≥16 s remaining | 314 CR |
| 45 | c-45 | Shadow Pack | intercept | 7.24 | Down 4 storm patrol fighters | Aggressive intercept cadence demanding radar tracking | Finish with ≥65% hull | 332 CR |
| 46 | c-46 | Relay Strike | strike | 7.45 | Destroy 3 storm relay targets | Combines windy dive passes with faster airborne resistance | Finish with ≥65% hull | 350 CR |
| 47 | c-47 | Eye of the Gale | precision | 7.66 | Thread all 8 gale rings | Adds an 8th ring pushing smooth high-speed precision | Finish with ≥75% hull | 368 CR |
| 48 | c-48 | Whiteout Hold | endurance | 7.87 | Survive 80 s & down 3 fighters | Peak endurance trial uniting flares, crosswinds & energy control | Finish with ≥65% hull | 386 CR |
| 49 | c-49 | Tempest Gauntlet | mixed | 8.08 | Clear 6 gates & 3 targets | Combined storm assault testing every learned mechanic | Clear in under 125 s | 404 CR |
| 50 | c-50 | Boss: Tempest Spectre | boss (3p) | 8.55 | Defeat S-05 TEMPEST SPECTRE (3 phases) | High-intensity storm boss with rapid volley phase shifts | Finish with ≥55% hull | 1250 CR |

## Stage 6 — Apex Frontier (Levels 51–60)

- **Departure (Lv 51):** Advanced Airfield (~11.5 s, Skip Intro on repeat)
- **Boss (Lv 60):** APEX SOVEREIGN
- **Atmosphere:** `frontier` biome · 17.28h · turbidity 4.5 · humidity 0.52
- **Summary:** Futuristic frontier airfield uniting every navigation, endurance, and boss skill for the finale.

| Lv | ID | Name | Activity | Diff | Objective | What Makes It Different | Bonus Goal | First-Time Reward |
| :-: | :-: | :--- | :--- | :-: | :--- | :--- | :--- | :-: |
| 51 | c-51 | Frontier Ignition | departure | 7.75 | Complete frontier launch & clear 5 gates | Final stage departure starting near Stage 5 Lv 8–9 intensity | Finish with ≥75% hull | 295 CR |
| 52 | c-52 | Vector Trial | gates | 7.96 | Clear all 7 vector gates | Rapid direction shifts rewarding full throttle discipline | Clear in under 74 s | 313 CR |
| 53 | c-53 | Perimeter Sweep | exploration | 8.17 | Clear 6 gates & strike 3 sites | Blends high-tempo canyon navigation with multi-site strikes | Accuracy ≥55% | 331 CR |
| 54 | c-54 | Mach Corridor | timed-route | 8.38 | Clear 8 Mach gates before timeout | Fastest timed course in the entire 60-level Career | Keep ≥15 s remaining | 349 CR |
| 55 | c-55 | Apex Guard | intercept | 8.59 | Down 5 frontier interceptors | Largest pure dogfight squadron in Career Mode (5 jets) | Finish with ≥65% hull | 367 CR |
| 56 | c-56 | Citadel Strike | strike | 8.80 | Destroy 4 frontier installations | Highest ground-strike pressure with smart checkpoint balance | Finish with ≥60% hull | 385 CR |
| 57 | c-57 | Horizon Rings | precision | 9.01 | Thread all 8 horizon rings | Final precision mastery exam with minimal slip allowance | Finish with ≥75% hull | 403 CR |
| 58 | c-58 | Frontier Siege | endurance | 9.22 | Survive 85 s & down 3 fighters | Ultimate endurance test before the two finale sorties | Finish with ≥60% hull | 421 CR |
| 59 | c-59 | Gate to Sovereign | mixed | 9.43 | Clear 7 gates & 3 targets | Grand synthesis run uniting every skill from Stages 1–6 | Clear in under 130 s | 439 CR |
| 60 | c-60 | Finale: Apex Sovereign | boss (4p) | 9.90 | Defeat S-06 APEX SOVEREIGN (4 phases) | Final 4-phase boss unlocking the Career Complete screen | Finish with ≥55% hull | 1400 CR |
