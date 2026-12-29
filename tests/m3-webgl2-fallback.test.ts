import { describe, expect, it } from 'vitest';
import { createApexRenderer } from '../src/render/createRenderer';
import type { ApexRenderer } from '../src/render/renderTypes';
import bldgFragSrc from '../src/render/shaders/gl/bldg.frag.glsl?raw';
import coneFragSrc from '../src/render/shaders/gl/cone.frag.glsl?raw';
import instSimpleFragSrc from '../src/render/shaders/gl/instSimple.frag.glsl?raw';
import jetFragSrc from '../src/render/shaders/gl/jet.frag.glsl?raw';
import postFragSrc from '../src/render/shaders/gl/post.frag.glsl?raw';
import shipFragSrc from '../src/render/shaders/gl/ship.frag.glsl?raw';
import skyFragSrc from '../src/render/shaders/gl/sky.frag.glsl?raw';
import terrainFragSrc from '../src/render/shaders/gl/terrain.frag.glsl?raw';
import { generateErodedTerrainChunk } from '../src/terrain/erosion';
import { solveWfcAirbase } from '../src/wfc/solver';

function makeStubRenderer<B extends 'webgpu' | 'webgl2'>(backend: B): ApexRenderer & { readonly backend: B } {
  return {
    backend,
    quality: 'standard',
    lastIblBakeTod: null,
    projectWorld: () => ({ x: 0, y: 0, visible: false }),
    render: () => {},
    dispose: () => {},
  };
}

describe('M3.2 WebGL2 fallback selection and GLSL ES 3.00 parity checks', () => {
  const terrain = generateErodedTerrainChunk({
    id: 'gl-fb-t',
    seed: 99,
    revision: 1,
    size: 16,
    chunkX: 0,
    chunkZ: 0,
    worldExtentMeters: 512,
    erosion: {
      iterations: 20,
      inertia: 0.08,
      sedimentCapacityFactor: 4,
      minSedimentCapacity: 0.01,
      erodeSpeed: 0.3,
      depositSpeed: 0.3,
      evaporateSpeed: 0.02,
      gravityMps2: 9.80665,
      dropletRadius: 2,
      maxLifetimeSteps: 10,
    },
  });
  const wfc = solveWfcAirbase({
    id: 'gl-fb-w',
    seed: 99,
    revision: 1,
    baseName: 'GLTEST',
    gridWidth: 4,
    gridDepth: 4,
    cellSizeMeters: 48,
    worldOriginMeters: [0, 0, 0],
  });
  const fakeCanvas = {} as HTMLCanvasElement;

  it('prefers WebGPU, falls back to WebGL2, then null (Canvas2D)', async () => {
    const gpu = makeStubRenderer('webgpu');
    const gl = makeStubRenderer('webgl2');

    const r1 = await createApexRenderer(fakeCanvas, terrain.heights, terrain.size, terrain.meta, wfc, () => 0, {
      tryWebGpu: async () => gpu,
      tryWebGl2: () => gl,
    });
    expect(r1?.backend).toBe('webgpu');

    const r2 = await createApexRenderer(fakeCanvas, terrain.heights, terrain.size, terrain.meta, wfc, () => 0, {
      tryWebGpu: async () => null,
      tryWebGl2: () => gl,
    });
    expect(r2?.backend).toBe('webgl2');

    const r3 = await createApexRenderer(fakeCanvas, terrain.heights, terrain.size, terrain.meta, wfc, () => 0, {
      tryWebGpu: async () => { throw new Error('GPU blocked'); },
      tryWebGl2: () => gl,
    });
    expect(r3?.backend).toBe('webgl2');

    const r4 = await createApexRenderer(fakeCanvas, terrain.heights, terrain.size, terrain.meta, wfc, () => 0, {
      tryWebGpu: async () => null,
      tryWebGl2: () => null,
    });
    expect(r4).toBeNull();
  });

  it('keeps Phase 1.1 continuous flame palette and GLSL ES 3.00 headers intact', () => {
    for (const src of [skyFragSrc, terrainFragSrc, jetFragSrc, coneFragSrc, bldgFragSrc, shipFragSrc, instSimpleFragSrc, postFragSrc]) {
      expect(src.startsWith('#version 300 es')).toBe(true);
    }
    // Verify Phase 1.1 Option A continuous flame colors & smooth falloff present in GLSL.
    expect(coneFragSrc).toContain('vec3(2.45, 1.98, 1.18)');
    expect(coneFragSrc).toContain('vec3(1.65, 0.68, 0.18)');
    expect(coneFragSrc).toContain('vec3(0.24, 0.46, 1.15)');
    expect(coneFragSrc).toContain('exp(-v * 2.15)');
    // Verify Phase 1 smoked glass canopy & matte body roughness in GLSL.
    expect(jetFragSrc).toContain('isCanopyGlass');
    expect(jetFragSrc).toContain('0.16');
    // Verify Interior Mapping & HDR composite present in M3.3 shaders.
    expect(bldgFragSrc).toContain('uPostParams.w');
    expect(shipFragSrc).toContain('consoleGlow');
    expect(postFragSrc).toContain('interleavedGradientNoise');
  });
});
