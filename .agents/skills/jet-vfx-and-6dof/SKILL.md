---
name: jet-vfx-and-6dof
description: Quaternion 6-DOF attitude, wingtip vortices, shock diamonds, and vapor cones.
---

# jet-vfx-and-6dof

Governs aircraft kinematics and supersonic/high-G aerodynamics VFX: **Quaternion Rotation**, **Wingtip Vortices**, **Shock Diamonds**, and **Vapor Cone**.

## Inputs
- Fixed simulation step (`fixedDtSec`), pilot/AI control inputs (pitch, roll, yaw, throttle, afterburner), and airframe parameters.
- Local air density, altitude, speed of sound, and `AtmosphereState.humidity`.
- `EntityState` and `VfxState` (`shared/StateSnapshot.ts`).

## Outputs
- Updated unit-quaternion `orientationQuat` `[x, y, z, w]`, `positionMeters`, `velocityMps`, and `angularVelocityRadPerSec`.
- Updated `VfxState` intensities (`wingtipVortexIntensity`, `shockDiamondIntensity`, `shockDiamondFrequency`, `vaporConeIntensity`, `mach`, `angleOfAttackRad`).
- Preallocated ribbon/mesh/shader instance buffers for vortices, exhaust plume, and transonic condensation cone.

## Shader & Math Guardrails
- Store and integrate flight attitude solely with unit **Quaternion Rotation** (no Euler integration, no gimbal lock). Renormalize after integration and use shortest-arc SLERP for interpolation/reconciliation.
- Clamp `dt`, AoA, Mach, and normalizations; assert zero `NaN`/`Inf` in state outputs.
- **Wingtip Vortices**: Use fixed-capacity ring buffers per jet; skip emitting degenerate segments when displacement is below epsilon; fade cleanly by age, speed, and AoA.
- **Shock Diamonds**: Drive periodic standing-wave spacing and luminance from throttle/afterburner state, exit velocity, and ambient pressure ratio; soft-fade intersections against scene depth.
- **Vapor Cone**: Drive cone shell geometry/alpha from transonic Mach window (peaking near Mach `1.0`), `humidity`, and AoA with smoothstep entry/exit and Fresnel edge fade.

## Fallback Rules
- Cap active ribbon vertices and plume overdraw per jet by quality tier; disable far-field vortices/vapor cones beyond visual LOD thresholds while preserving core attitude/physics parity.
- Keep plume glow readable even when bloom/post-FX is disabled on low quality tiers.

## Verification Checklist
- Full vertical loop and inverted roll produce smooth attitude with zero gimbal flip and `|q| ≈ 1.0`.
- Ring buffers never allocate after initialization during sustained flight.
- Mach sweep (`0.5 → 1.4`) triggers vapor cone transition and afterburner shock diamond response monotonically.
