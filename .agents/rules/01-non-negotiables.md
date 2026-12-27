---
trigger: always_on
---
# 01 — Non-Negotiables (Project Contrail / APEX-HTML5)

All work in `D:\Game` targets an HTML5/WebGPU fighter jet game using a right-handed, Y-up, meters-based coordinate frame and fixed-dt simulation.

## The 13 Non-Negotiable Systems
1. **Hydraulic Erosion**: Deterministic droplet/flux erosion baked from seeded terrain manifests; never ship raw flat or un-eroded heightfields as the final terrain path.
2. **Geometry Clipmaps**: Nested, camera-snapped clipmap rings with vertex morphing to cover vast flight ranges without popping, cracks, or T-junctions.
3. **Texture Splatting**: Physically grounded height-, slope-, and curvature-driven material blending across terrain layers (rock, scree, grass, sand, snow, runway).
4. **Rayleigh Scattering**: Physically motivated atmospheric scattering (paired with Mie phase/haze) driving sky dome color, horizon aerial perspective, and sun tinting.
5. **Image-Based Lighting**: Prefiltered environment cubemaps (irradiance + radiance/specular mip chain) and BRDF integration driving aircraft, canopy, and ground-metal reflections.
6. **Crepuscular Rays**: Occlusion-aware light shafts derived from sun direction and terrain/cloud/structure depth.
7. **Wingtip Vortices**: Dynamic ribbon/trail vortices gated by lift, angle of attack, speed, and air density with bounded ring-buffer storage.
8. **Shock Diamonds**: Afterburner exhaust plume Mach diamonds modulated by throttle, altitude/pressure, and nozzle exit velocity.
9. **Vapor Cone**: Transonic Prandtl-Glauert condensation cone emerging near Mach 1, modulated by humidity and local Mach/AoA.
10. **Wave Function Collapse**: Seeded constraint-based procedural generation for airbases, runway compounds, and ground facility layouts with guaranteed solvable output.
11. **Interior Mapping**: Single-pass tangent-space ray-box interior parallax shaders for hangar bays, control towers, and base windows without extra interior geometry.
12. **Quaternion Rotation**: Unit-quaternion 6-DOF attitude storage, integration, and interpolation across physics, rendering, and network snapshots; never integrate or store Euler angles for flight state.
13. **Solo Offline + Large-Scale Multiplayer**: One shared deterministic fixed-dt simulation core serving zero-dependency solo offline play and sharded authoritative multiplayer rooms.

## Integrity Rules
- Never remove, downgrade into permanent stubs, or silently bypass any of the 13 systems above.
- Keep cross-module wire and asset contracts strictly typed in `shared/` (`StateSnapshot.ts`, `TerrainChunkMeta.ts`, `WfcSeedManifest.ts`).
- Keep `node_modules/` and build artifacts out of Git; maintain clean, rollbackable commits per phase.
- Ask before installing unapproved external packages, downloading browser binaries, or modifying global MCP/user configuration.
