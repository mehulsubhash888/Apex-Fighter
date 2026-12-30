import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import type { DepartureSurfaceSpec } from '../sim/world';
import { tryCreateApexWebGpuRenderer } from './renderer';
import type { ApexRenderer } from './renderTypes';
import { tryCreateApexWebGl2Renderer } from './webgl2Renderer';

export interface RendererFactoryDeps {
  readonly tryWebGpu?: typeof tryCreateApexWebGpuRenderer;
  readonly tryWebGl2?: typeof tryCreateApexWebGl2Renderer;
}

/**
 * Deterministic renderer backend fallback chain:
 * 1) WebGPU primary
 * 2) WebGL2 first-class 3D fallback
 * 3) null -> Canvas2D HUD fallback
 */
export async function createApexRenderer(
  canvas: HTMLCanvasElement,
  initialHeights: Float32Array,
  initialSize: number,
  initialMeta: TerrainChunkMeta,
  initialManifest: WfcSeedManifest,
  terrainHeightAt: (x: number, z: number) => number,
  deps?: RendererFactoryDeps,
  departureSurface?: DepartureSurfaceSpec | null,
): Promise<ApexRenderer | null> {
  const gpuFn = deps?.tryWebGpu ?? tryCreateApexWebGpuRenderer;
  const glFn = deps?.tryWebGl2 ?? tryCreateApexWebGl2Renderer;
  try {
    const webgpu = await gpuFn(canvas, initialHeights, initialSize, initialMeta, initialManifest, terrainHeightAt, departureSurface);
    if (webgpu) return webgpu;
  } catch {
    // Continue to WebGL2 fallback.
  }
  try {
    const webgl2 = glFn(canvas, initialHeights, initialSize, initialMeta, initialManifest, terrainHeightAt, departureSurface);
    if (webgl2) return webgl2;
  } catch {
    // Continue to Canvas2D fallback.
  }
  return null;
}
