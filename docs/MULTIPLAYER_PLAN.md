# Apex-Fighter — Future Online Multiplayer Plan

> **Important honest status:** Real online multiplayer does **not** exist today. There are **no** live game servers, **no** online room codes, and friends **cannot** join each other over the internet yet. **Solo Offline** is the fully playable release mode.

---

## What Already Exists Locally

The codebase already includes a clean local simulation boundary ready for future networking:

- `src/net/shardServer.ts` (`SpatialShardServer`): runs the exact same fixed-timestep (`60 Hz`) quaternion 6-DOF flight math in spatially partitioned grid cells (`2048 m × 2048 m`) with Area-of-Interest (AOI) filtering.
- `src/net/predictionClient.ts` (`PredictionClient` + `LoopbackShardTransport`): local in-browser simulation of `60 ms` RTT, jitter, packet drops, input reconciliation, and shortest-arc quaternion SLERP interpolation.
- `src/net/snapshotCodec.ts`: binary `APX2` packet encoder/decoder with smallest-three quaternion quantization.
- In-game **Multiplayer Lab (Local Test Only)**: lets developers test prediction and smoothing strictly inside one browser tab with zero network traffic.

---

## What Real Online Friend Rooms & Co-Op Still Need

1. **Authoritative Game Server Hosting**
   - A small real-time WebSocket server running `SpatialShardServer` (Node.js / Bun / Durable Objects / Colyseus / dedicated VPS).
   - Automatic HTTPS/WSS (`wss://`) TLS certificates so browser portals allow the connection.
   - Multiple regional instances (e.g., EU, US-East, Asia) if players report high ping.
2. **Room Management & Matchmaking**
   - Private 4–6 character friend room codes (create / join / ready-up / host migration / clean close after inactivity).
   - Optional public co-op lobby (e.g., 2–4 players defending a fleet or clearing `M3`/`M4` together) before attempting large free-for-all rooms.
   - Disconnect & reconnect handling (grace window, clean despawn).
3. **Safety, Moderation & Portal Compliance**
   - **Callsigns & Names:** profanity/slur filter + length/character validation on the server, or preset callsigns only (simplest and safest for younger portal players!).
   - **Chat:** recommended **off** (or quick-chat presets like *"Need cover!"*, *"Target locked!"*) to avoid heavy moderation risk and portal compliance issues.
   - **Anti-Cheat:** server computes damage, cooldowns, ammo, hit validation, and currency rewards—clients only send flight/fire inputs. Rate-limit packets and room creation.
   - **Portal Rules:** confirm Poki/CrazyGames CSP/network allowlists for external WebSocket URLs and never expose private keys in client code.
4. **Shared World State Sync**
   - Today `SpatialShardServer` syncs jet transforms. Online co-op also needs server-authoritative sync for **missiles, cannon hits, AI drones, naval fleet HP, sky gates, flares, and mission win/loss state**.
5. **Monitoring, Privacy & Support**
   - Crash logs, server CPU/RAM alerts, basic abuse rate-limiting, updated privacy statement covering temporary session IP/room metadata, and keeping `support.apexfighter@gmail.com` for bug/abuse reports.

---

## Rough Ongoing Cost Guide (Estimates Only — Not Quotes)

Costs depend heavily on concurrent players and region:

| Stage | Setup | Rough Monthly Cost |
| :--- | :--- | :--- |
| **Prototype / Friends Test** | 1 small VPS or managed Node instance (e.g., 1–2 vCPU, 1–2 GB RAM) | ~\$5–\$15 / month |
| **Small Public Co-Op (100s DAU)** | 1–2 regional servers + basic TLS/monitoring | ~\$20–\$80 / month |
| **Growing Traffic (1,000s CCU)** | Multi-region auto-scaled game servers + load balancing + bandwidth | ~\$150–\$600+ / month |

*Note:* Solo offline builds hosted on Poki/CrazyGames have **zero** game-server hosting cost to you.

---

## Decisions Needed From Owner Before Building Online Multiplayer

1. **Goal:** Start with **2–4 player private friend co-op** (recommended), or larger public rooms?
2. **Budget:** Are you comfortable with an ongoing monthly server bill (~\$5–\$80/month early on), or prefer keeping Apex-Fighter **zero-cost Solo Offline** until portal player feedback justifies servers?
3. **Player Names / Chat:** Prefer **preset callsigns + quick pings** (lowest moderation burden, best for portals) or custom usernames?
4. **Hosting Choice:** Managed WebSocket platform (faster setup) vs self-managed VPS (cheaper, more maintenance)?
5. **Accounts:** Guest session only (no logins/passwords — recommended for Poki/CrazyGames) or persistent cross-device accounts?

No servers have been created, purchased, or deployed. Solo Offline remains completely independent and playable.
