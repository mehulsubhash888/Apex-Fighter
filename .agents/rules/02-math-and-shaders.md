---
trigger: always_on
---
# 02 — Math, Coordinates, and Shaders

## Coordinate & Unit Conventions
- Right-handed, Y-up: `+X` right, `+Y` up, `-Z` forward.
- SI units everywhere: meters (`m`), seconds (`s`), radians (`rad`), meters per second (`m/s`), kilograms (`kg`).
- Quaternions are stored scalar-last `[x, y, z, w]` as unit length (`|q| = 1 ± 1e-5`).

## 6-DOF & Numerical Guardrails
- **Quaternion Rotation**: Integrate attitude via `q_next = normalize(q + 0.5 * dt * (q ⊗ [ωx, ωy, ωz, 0]))` (or exact exponential map for large `|ω| * dt`). Interpolate with shortest-arc SLERP (flip `q1` if `dot(q0, q1) < 0`).
- Clamp `dt` strictly (`0 < dt <= MAX_FIXED_DT`) and guard all divisions, `sqrt`, `normalize`, `pow`, and `acos` inputs against zero, negative domains, `NaN`, and `Inf`.
- Render using camera-relative world offsets (or float64-to-float32 origin rebasing) so vertex positions never jitter at large distances or supersonic speeds.

## Terrain & Procedural Math
- **Hydraulic Erosion**: Seeded PRNG, bounded droplet lifetime and radius, conserved sediment transfer, and height clamp checks to prevent spikes or craters diverging to `NaN`.
- **Geometry Clipmaps**: Snap each ring center to multiples of its coarse grid spacing (`2 * vertexSpacing`) and smoothly morph outer-ring vertices between fine and coarse heights across `[morphStart, morphEnd]`.
- **Texture Splatting**: Normalize layer blend weights so they sum to `1.0`, use triplanar or slope-aware projection on steep cliffs to prevent UV stretching, and preserve linear albedo/roughness spaces.
- **Wave Function Collapse**: Deterministic seeded RNG, explicit socket compatibility on `+X / -X / +Z / -Z`, bounded backtracking/restart budget, and strict validation that zero cells remain uncollapsed before emitting `WfcSeedManifest`.

## Atmosphere, Lighting & VFX Shaders
- Work in linear HDR color space; apply exposure and filmic/ACES tone mapping once at final composite.
- **Rayleigh Scattering**: Compute optical depth with safe atmosphere radius clamps and combine Rayleigh phase `3/(16π) * (1 + cos²θ)` with anisotropic Mie scattering; derive aerial perspective from the same parameters.
- **Image-Based Lighting**: Regenerate or cross-fade prefiltered irradiance/radiance cubemaps cleanly when `timeOfDayHours` shifts noticeably; guard roughness MIP selection (`[0, maxMip]`).
- **Crepuscular Rays**: Apply depth/occlusion masks before radial blur or raymarch accumulation, clamp radial step count and decay factor, and gracefully scale step count by quality tier.
- **Wingtip Vortices**: Fade opacity smoothly at low AoA/speed and strip birth/death ends; orient ribbons stably around velocity without degenerate zero-length tangents.
- **Shock Diamonds**: Drive periodic standing-wave brightness from nozzle pressure ratio, throttle/afterburner, and Mach number; add depth fade where plumes intersect ground/hangars.
- **Vapor Cone**: Gate condensation shell intensity on transonic band (`mach` near `0.95–1.05`), humidity, and AoA; avoid hard opacity clipping.
- **Interior Mapping**: Transform view ray into room tangent space, guard division-by-zero on axis-aligned rays (`sign(r) * max(|r|, 1e-5)`), intersect back/side/floor/ceiling planes cleanly, and modulate emissive windows by time of day.
