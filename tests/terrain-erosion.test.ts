import { describe, expect, it } from 'vitest';
import {
  computeClipmapLodInfo,
  computeClipmapMorphFactor,
  computeSplatWeights,
  generateErodedTerrainChunk,
  snapClipmapCenter,
} from '../src/terrain/erosion';

describe('Hydraulic Erosion, Geometry Clipmaps, and Texture Splatting', () => {
  it('generates identical heightfieldHash for identical seed and diverges for another seed', () => {
    const erosion = {
      iterations: 1500,
      inertia: 0.08,
      sedimentCapacityFactor: 4.0,
      minSedimentCapacity: 0.01,
      erodeSpeed: 0.3,
      depositSpeed: 0.3,
      evaporateSpeed: 0.02,
      gravityMps2: 9.80665,
      dropletRadius: 3,
      maxLifetimeSteps: 32,
    };

    const a = generateErodedTerrainChunk({
      id: 'c-0-0',
      seed: 1337,
      revision: 1,
      size: 48,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: 2048,
      erosion,
    });
    const b = generateErodedTerrainChunk({
      id: 'c-0-0',
      seed: 1337,
      revision: 1,
      size: 48,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: 2048,
      erosion,
    });
    const c = generateErodedTerrainChunk({
      id: 'c-0-0',
      seed: 7331,
      revision: 1,
      size: 48,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: 2048,
      erosion,
    });

    expect(a.meta.heightfieldHash).toBe(b.meta.heightfieldHash);
    expect(a.meta.heightfieldHash).not.toBe(c.meta.heightfieldHash);
    expect(a.meta.heightMaxMeters).toBeGreaterThan(a.meta.heightMinMeters);
    for (const h of a.heights) {
      expect(Number.isFinite(h)).toBe(true);
    }
  });

  it('snaps Geometry Clipmap rings to coarse grid multiples and morphs monotonically', () => {
    const lod0 = computeClipmapLodInfo(0, 65, 2048);
    const lod1 = computeClipmapLodInfo(1, 65, 2048);
    expect(lod1.worldExtentMeters).toBe(lod0.worldExtentMeters * 2);
    expect(lod1.vertexSpacingMeters).toBe(lod0.vertexSpacingMeters * 2);

    const step = 2 * lod0.vertexSpacingMeters;
    expect(snapClipmapCenter(step * 3.4, lod0.vertexSpacingMeters)).toBeCloseTo(step * 3, 5);
    expect(computeClipmapMorphFactor(0, lod0)).toBe(0);
    expect(computeClipmapMorphFactor(lod0.morphEndMeters + 10, lod0)).toBe(1);
    const mid = computeClipmapMorphFactor(
      (lod0.morphStartMeters + lod0.morphEndMeters) * 0.5,
      lod0,
    );
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);
  });

  it('normalizes Texture Splatting layer weights to sum to 1.0 across biomes and slopes', () => {
    const cases: [number, number, boolean][] = [
      [5, 0.1, false],
      [90, 0.2, false],
      [180, 0.55, false],
      [220, 1.2, false],
      [390, 0.15, false],
      [0, 0, true],
    ];
    for (const [alt, slope, isRunway] of cases) {
      const w = computeSplatWeights(alt, slope, isRunway);
      const sum = w.sand + w.grass + w.scree + w.rock + w.snow + w.runway;
      expect(Math.abs(sum - 1)).toBeLessThan(1e-4);
    }
  });
});
