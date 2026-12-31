import { describe, expect, it } from 'vitest';
import { QUALITY_TIER_BUDGETS } from '../shared/QualityTier';
import { writeCameraRelativeViewProj, writeSunOrthoViewProj } from '../src/render/mat4';
import { ParticlePool } from '../src/render/particlePool';
import {
  createPackedFleetBuffers,
  getOrdnanceLocalOffsets,
  packFleetAndGates,
  projectWorldPoint,
  SharedCameraRig,
} from '../src/render/sceneData';
import {
  clearProceduralTextureCache,
  getCachedProceduralTextures,
  getProceduralTextureBakeCount,
} from '../src/render/textures';
import { SimulationWorld } from '../src/sim/world';

function transformZ(m: Float32Array, x: number, y: number, z: number): { ndcZ: number; w: number } {
  const cz = (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z + (m[14] ?? 0);
  const cw = (m[3] ?? 0) * x + (m[7] ?? 0) * y + (m[11] ?? 0) * z + (m[15] ?? 0);
  return { ndcZ: cz / cw, w: cw };
}

describe('M3.1 shared render foundation, GL clip-space matrices, and texture caching', () => {
  it('maps perspective depth to [0, 1] for WebGPU and [-1, 1] for WebGL2', () => {
    const gpuMat = new Float32Array(16);
    const glMat = new Float32Array(16);
    const near = 1;
    const far = 1000;
    writeCameraRelativeViewProj([0, 0, 0, 1], Math.PI / 3, 16 / 9, near, far, gpuMat, 0, 'webgpu');
    writeCameraRelativeViewProj([0, 0, 0, 1], Math.PI / 3, 16 / 9, near, far, glMat, 0, 'webgl');

    expect(transformZ(gpuMat, 0, 0, -near).ndcZ).toBeCloseTo(0, 5);
    expect(transformZ(gpuMat, 0, 0, -far).ndcZ).toBeCloseTo(1, 5);
    expect(transformZ(glMat, 0, 0, -near).ndcZ).toBeCloseTo(-1, 5);
    expect(transformZ(glMat, 0, 0, -far).ndcZ).toBeCloseTo(1, 5);

    // Default call must match explicit 'webgpu' exactly.
    const defaultMat = new Float32Array(16);
    writeCameraRelativeViewProj([0, 0, 0, 1], Math.PI / 3, 16 / 9, near, far, defaultMat, 0);
    expect(Array.from(defaultMat)).toEqual(Array.from(gpuMat));
  });

  it('maps sun orthographic depth to [0, 1] for WebGPU and [-1, 1] for WebGL2', () => {
    const gpuOrtho = new Float32Array(16);
    const glOrtho = new Float32Array(16);
    const nearZ = 100;
    const farZ = 5600;
    // Sun directly overhead (+Y) so forward light ray travels straight down (-Y).
    writeSunOrthoViewProj([0, 1, 0], 1000, nearZ, farZ, gpuOrtho, 0, 'webgpu');
    writeSunOrthoViewProj([0, 1, 0], 1000, nearZ, farZ, glOrtho, 0, 'webgl');

    // Origin sits at mid-depth eyeDist = (nearZ + farZ) / 2.
    expect(transformZ(gpuOrtho, 0, 0, 0).ndcZ).toBeCloseTo(0.5, 5);
    expect(transformZ(glOrtho, 0, 0, 0).ndcZ).toBeCloseTo(0.0, 5);
    const halfDepth = (farZ - nearZ) * 0.5;
    expect(transformZ(gpuOrtho, 0, halfDepth, 0).ndcZ).toBeCloseTo(0.0, 5);
    expect(transformZ(gpuOrtho, 0, -halfDepth, 0).ndcZ).toBeCloseTo(1.0, 5);
    expect(transformZ(glOrtho, 0, halfDepth, 0).ndcZ).toBeCloseTo(-1.0, 5);
    expect(transformZ(glOrtho, 0, -halfDepth, 0).ndcZ).toBeCloseTo(1.0, 5);
  });

  it('caches static procedural textures across repeated requests', () => {
    clearProceduralTextureCache();
    const a = getCachedProceduralTextures(64);
    const b = getCachedProceduralTextures(64);
    expect(a).toBe(b);
    expect(getProceduralTextureBakeCount()).toBe(1);
    expect(a.terrainDetail.length).toBe(64 * 64 * 4);
    expect(a.jetSkin.length).toBe(64 * 64 * 4);
    clearProceduralTextureCache();
  });

  it('keeps SharedCameraRig, fleet packers, ordnance offsets, and projection deterministic', () => {
    const world = new SimulationWorld({
      id: 'm31-test',
      seed: 42,
      sortie: 'ocean-strike',
      missionId: 'm1-ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 13.5,
      humidity: 0.6,
      turbidity: 2.2,
    });
    const snap = world.createSnapshot();
    const player = snap.entities[0]!;
    const rig = new SharedCameraRig();
    const particles = new ParticlePool();

    for (const mode of ['orbit', 'chase', 'cockpit', 'front', 'target', 'crash'] as const) {
      const res = rig.update(player, snap, mode, {
        gates: world.gates,
        groundTargets: world.groundTargets,
        tracers: [],
        particles,
        cameraMode: mode,
        screenShake: 0,
        liveryIndex: 0,
        lockedTargetPos: [0, 90, -200],
        stallActive: false,
        crashPos: [0, 90, 0],
        crashTimerSec: 1.0,
      });
      const qLen = Math.hypot(...res.renderQuat);
      expect(qLen).toBeCloseTo(1, 5);
      expect(res.camWorldPos.every(Number.isFinite)).toBe(true);
    }

    const fleetBufs = createPackedFleetBuffers();
    const counts = packFleetAndGates(world.groundTargets, world.gates, 1.0, fleetBufs);
    expect(counts.carrierCount).toBe(1);
    expect(counts.ddgCount).toBe(3);
    expect(counts.rigCount).toBe(2);
    expect(counts.wakeCount).toBeGreaterThan(0);
    expect(counts.radarCount).toBeGreaterThan(0);

    for (let idx = 0; idx < 3; idx++) {
      expect(getOrdnanceLocalOffsets(idx).length).toBe(4);
    }

    const vp = new Float32Array(16);
    writeCameraRelativeViewProj([0, 0, 0, 1], Math.PI / 3, 16 / 9, 0.5, 48000, vp, 0, 'webgl');
    const center = projectWorldPoint([0, 0, -100], [0, 0, 0], vp, 1280, 720);
    expect(center.visible).toBe(true);
    expect(center.x).toBeCloseTo(640, 1);
    expect(center.y).toBeCloseTo(360, 1);

    expect(QUALITY_TIER_BUDGETS['portal-fast'].shadowMapSize).toBe(0);
    expect(QUALITY_TIER_BUDGETS.standard.shadowMapSize).toBe(1024);
    expect(QUALITY_TIER_BUDGETS.cinema.shadowMapSize).toBe(2048);
  });
});
