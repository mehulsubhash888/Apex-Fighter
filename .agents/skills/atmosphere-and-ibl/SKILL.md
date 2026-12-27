---
name: atmosphere-and-ibl
description: Rayleigh scattering, IBL cubemaps, and crepuscular rays lighting pipeline.
---

# atmosphere-and-ibl

Physically motivated sky dome, aerial perspective, prefiltered Image-Based Lighting (IBL), and occlusion-aware crepuscular rays across **Ocean Strike** daylight and **Sunset Canyon** golden-hour biomes.

## Inputs
- `AtmosphereState` (`shared/StateSnapshot.ts`): normalized `sunDirection` (toward sun, RH Y-up), `timeOfDayHours` (`[0, 24)`), `turbidity` (`[1, 10]`), `humidity` (`[0, 1]`).
- `QualityTier` (`shared/QualityTier.ts`): `'portal-fast' | 'standard' | 'cinema'` driving `shaftSteps` (`0 / 10 / 18`) and `bloomEnabled`.
- `SceneUniforms`: `sunScreen` NDC visibility, `camQuat`, `clipParams.w` (`waterLevelMeters > 0` selects daylight ocean palette vs golden-hour canyon palette), linear HDR color target (`rgba16float`), and `sceneDepth` (`depth24plus`).

## Outputs
- Linear HDR sky dome (`skyAndPost.wgsl` -> `fsSkyHdr`) with layered cumulus clouds and solar aureole.
- Aerial perspective haze matched to sky horizon in `terrain.wgsl` and `entitiesAndVfx.wgsl`.
- Equirectangular environment radiance map (`128x64` RGBA8, HDR packed `* 0.25`) + Split-Sum GGX BRDF LUT (`64x64` RGBA8) baked in `src/render/ibl.ts`.
- Post-processed ACES filmic composite (`fsCompositePost`) with radial HDR bloom and depth-masked crepuscular rays.

## Math & Shader Guardrails
- **Rayleigh & Mie Scattering:** Clamp `cosTheta` to `[-1, 1]`, guard Mie denominator (`max(1 + g^2 - 2*g*cosTheta, 1e-4)^1.5`), clamp optical depth exponents non-negative, and apply tone mapping once at final composite.
- **IBL Dirty-Rebake:** Rebake environment map only when wrapped `|ΔtimeOfDayHours| >= 0.08` (`shouldRebakeIbl`) to avoid per-frame CPU/GPU stalls. Guard `roughness` in `[0.04, 1.0]` and `ndotv` in `[0.001, 1.0]`.
- **Crepuscular Rays:** Mask every radial sample by `sceneDepth >= 0.9999` so aircraft nozzles and terrain ridges never emit ghost rays. Clamp step count to `[0, 24]` and radial sample UVs to `[0.001, 0.999]`.
- **Exposure Balance:** Scale ocean-mode direct/IBL intensity and raise bloom threshold (`1.75` vs `1.15`) so metallic airframes and bright clouds do not clip to chalk white.

## Fallback Rules
- On `'portal-fast'`, set `shaftSteps = 0` and disable radial bloom while keeping Rayleigh sky gradient and aerial perspective active.
- Support offline-baked environment radiance / BRDF payloads for instant mobile portal boot.
- When WebGPU is unavailable, preserve sky/horizon gradient rendering in the fallback pipeline until the first-class WebGL2 renderer lands.
