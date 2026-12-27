import { describe, expect, it } from 'vitest';
import {
  buildGeometryClipmapMesh,
  createTerrainHeightSampler,
  packTerrainFieldTexture,
} from '../src/render/clipmapMesh';
import {
  bakeBrdfLut,
  bakeIblEnvironment,
  shouldRebakeIbl,
} from '../src/render/ibl';
import {
  projectDirectionToNdc,
  writeCameraRelativeViewProj,
} from '../src/render/mat4';
import {
  buildFighterJetMesh,
  buildUnitBuildingBox,
  buildVfxConeMesh,
} from '../src/render/sceneGeometry';
import { WingtipVortexPool } from '../src/render/vfxBuffers';
import { computeSunDirection } from '../src/sim/world';
import { generateErodedTerrainChunk } from '../src/terrain/erosion';
import { solveWfcAirbase } from '../src/wfc/solver';
import { WorldBakeClient } from '../src/workers/bakeClient';

describe('Phase 2 rendering geometry, IBL, VFX pools, and bake fallback', () => {
  it('builds nested Geometry Clipmap rings with valid indices and finite normals', () => {
    const mesh = buildGeometryClipmapMesh(4, 32, 24);
    expect(mesh.ringCount).toBe(4);
    expect(mesh.gridN).toBe(32);
    expect(mesh.indices.length % 3).toBe(0);

    const maxVert = mesh.vertices.length / 4;
    for (const idx of mesh.indices) {
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(maxVert);
    }

    const terrain = generateErodedTerrainChunk({
      id: 'p2-t',
      seed: 101,
      revision: 1,
      size: 32,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: 1024,
      erosion: {
        iterations: 400,
        inertia: 0.08,
        sedimentCapacityFactor: 4,
        minSedimentCapacity: 0.01,
        erodeSpeed: 0.3,
        depositSpeed: 0.3,
        evaporateSpeed: 0.02,
        gravityMps2: 9.80665,
        dropletRadius: 2,
        maxLifetimeSteps: 20,
      },
    });
    const packed = packTerrainFieldTexture(terrain.heights, terrain.size, 1024);
    expect(packed.length).toBe(32 * 32 * 4);
    for (let i = 0; i < packed.length; i += 4) {
      const nx = packed[i + 1] ?? 0;
      const nz = packed[i + 2] ?? 0;
      expect(Number.isFinite(packed[i] ?? 0)).toBe(true);
      expect(nx * nx + nz * nz).toBeLessThan(1.0001);
    }

    const sampler = createTerrainHeightSampler(terrain.heights, terrain.size, terrain.meta);
    expect(Number.isFinite(sampler(9999, -9999))).toBe(true);
  });

  it('bakes deterministic IBL radiance & BRDF LUT and gates rebakes by time-of-day delta', () => {
    const brdf = bakeBrdfLut(16, 8);
    expect(brdf.length).toBe(16 * 16 * 4);
    expect(shouldRebakeIbl(null, 12)).toBe(true);
    expect(shouldRebakeIbl(12.0, 12.02, 0.08)).toBe(false);
    expect(shouldRebakeIbl(23.95, 0.05, 0.08)).toBe(true);

    const noonEnv = bakeIblEnvironment(
      { sunDirection: computeSunDirection(12), timeOfDayHours: 12, turbidity: 2.5, humidity: 0.6 },
      32,
      16,
    );
    const nightEnv = bakeIblEnvironment(
      { sunDirection: computeSunDirection(0), timeOfDayHours: 0, turbidity: 2.5, humidity: 0.6 },
      32,
      16,
    );
    let noonSum = 0;
    let nightSum = 0;
    for (let i = 0; i < noonEnv.length; i += 4) {
      noonSum += (noonEnv[i] ?? 0) + (noonEnv[i + 1] ?? 0) + (noonEnv[i + 2] ?? 0);
      nightSum += (nightEnv[i] ?? 0) + (nightEnv[i + 1] ?? 0) + (nightEnv[i + 2] ?? 0);
    }
    expect(noonSum).toBeGreaterThan(nightSum * 5);
  });

  it('constructs valid jet (canopy/nozzle materials), building box, and VFX cone meshes', () => {
    const jet = buildFighterJetMesh();
    const box = buildUnitBuildingBox();
    const cone = buildVfxConeMesh(16, 0, 1, 1, 0.1);

    const mats = new Set<number>();
    for (let i = 8; i < jet.vertices.length; i += 9) mats.add(jet.vertices[i] ?? -1);
    expect(mats.has(0)).toBe(true); // Airframe
    expect(mats.has(1)).toBe(true); // Reflective canopy
    expect(mats.has(2)).toBe(true); // Exhaust nozzle

    for (const mesh of [jet, box, cone]) {
      const maxVert = mesh.vertices.length / mesh.floatStride;
      expect(mesh.indices.length % 3).toBe(0);
      for (const idx of mesh.indices) {
        expect(idx).toBeLessThan(maxVert);
      }
    }
  });

  it('keeps WingtipVortexPool zero-allocation and skips degenerate stationary samples', () => {
    const pool = new WingtipVortexPool({ capacity: 16, minSegmentMeters: 2, halfWidthMeters: 0.3 });
    const bufRef = pool.vertexBuffer;
    // Repeated stationary update only writes 1 sample -> 0 ribbon quads.
    pool.update([0, 100, 0], [0, 0, 0, 1], 0.9, 1 / 60);
    pool.update([0, 100, 0], [0, 0, 0, 1], 0.9, 1 / 60);
    expect(pool.buildCameraRelativeVertices([0, 100, 20], [1, 0, 0])).toBe(0);

    for (let i = 1; i <= 50; i++) {
      pool.update([0, 100, -i * 5], [0, 0, 0, 1], 0.85, 1 / 60);
    }
    const vertCount = pool.buildCameraRelativeVertices([0, 105, -230], [1, 0, 0]);
    expect(vertCount).toBeGreaterThan(0);
    expect(pool.vertexBuffer).toBe(bufRef); // Fixed buffer reused, zero heap realloc!
  });

  it('projects sun direction into camera-relative WebGPU NDC accurately', () => {
    const vp = new Float32Array(16);
    writeCameraRelativeViewProj([0, 0, 0, 1], Math.PI / 3, 16 / 9, 0.5, 48000, vp, 0);
    const front = projectDirectionToNdc([0, 0, -1], vp);
    expect(front[2]).toBe(1);
    expect(Math.abs(front[0])).toBeLessThan(1e-5);
    expect(Math.abs(front[1])).toBeLessThan(1e-5);

    const behind = projectDirectionToNdc([0, 0, 1], vp);
    expect(behind[2]).toBe(0);
  });

  it('falls back synchronously in WorldBakeClient matching direct erosion and WFC hashes', async () => {
    const client = new WorldBakeClient();
    const erosion = {
      iterations: 500,
      inertia: 0.08,
      sedimentCapacityFactor: 4,
      minSedimentCapacity: 0.01,
      erodeSpeed: 0.3,
      depositSpeed: 0.3,
      evaporateSpeed: 0.02,
      gravityMps2: 9.80665,
      dropletRadius: 2,
      maxLifetimeSteps: 20,
    };
    const [tClient, wClient] = await Promise.all([
      client.bakeTerrain({
        id: 'sync-t',
        seed: 777,
        revision: 1,
        size: 32,
        chunkX: 0,
        chunkZ: 0,
        worldExtentMeters: 1024,
        erosion,
      }),
      client.bakeWfc({
        id: 'sync-w',
        seed: 777,
        revision: 1,
        baseName: 'SYNC',
        gridWidth: 5,
        gridDepth: 5,
        cellSizeMeters: 48,
        worldOriginMeters: [0, 0, 0],
      }),
    ]);
    client.dispose();

    const tDirect = generateErodedTerrainChunk({
      id: 'sync-t',
      seed: 777,
      revision: 1,
      size: 32,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: 1024,
      erosion,
    });
    const wDirect = solveWfcAirbase({
      id: 'sync-w',
      seed: 777,
      revision: 1,
      baseName: 'SYNC',
      gridWidth: 5,
      gridDepth: 5,
      cellSizeMeters: 48,
      worldOriginMeters: [0, 0, 0],
    });
    expect(tClient.meta.heightfieldHash).toBe(tDirect.meta.heightfieldHash);
    expect(wClient.manifestHash).toBe(wDirect.manifestHash);
  });
});
