import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import { clamp } from '../math/quat';

export interface ClipmapMeshData {
  /** Interleaved float32 vertices: [gridX, gridZ, level, spacingMeters]. */
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly ringCount: number;
  readonly gridN: number;
  /** Cumulative index counts for drawing 1..ringCount rings cleanly by QualityTier. */
  readonly ringIndexCounts: readonly number[];
}

/**
 * Generates nested Geometry Clipmap rings:
 * - Level 0 is a full N x N grid covering [-half, +half].
 * - Levels 1..ringCount-1 are hollow square rings skipping the inner hole covered by level-1,
 *   eliminating overdraw while keeping vertex count compact and snapped to coarse grid steps.
 * Each ring stores (gridX, gridZ) in integer cell coords [-halfCells, +halfCells], level, and spacing.
 */
export function buildGeometryClipmapMesh(
  ringCount: number,
  gridCellsPerSide: number,
  baseSpacingMeters: number,
): ClipmapMeshData {
  const safeRings = Math.max(1, Math.min(6, Math.floor(ringCount)));
  // Force even cell count divisible by 4 so nested half-hole aligns cleanly with parent ring.
  const evenN = Math.max(24, Math.floor(gridCellsPerSide / 4) * 4);
  const half = evenN / 2;
  // Overlap parent ring by 2 coarse cells so independent 2*spacing ring snapping never opens a crack.
  const innerHoleHalf = Math.max(2, evenN / 4 - 2);

  const verts: number[] = [];
  const inds: number[] = [];
  const ringIndexCounts: number[] = [];

  for (let level = 0; level < safeRings; level++) {
    const spacing = baseSpacingMeters * (1 << level);
    const baseVertex = verts.length / 4;
    const stride = evenN + 1;

    for (let z = 0; z <= evenN; z++) {
      for (let x = 0; x <= evenN; x++) {
        verts.push(x - half, z - half, level, spacing);
      }
    }

    for (let z = 0; z < evenN; z++) {
      for (let x = 0; x < evenN; x++) {
        if (level > 0) {
          const cx = x - half + 0.5;
          const cz = z - half + 0.5;
          if (Math.abs(cx) < innerHoleHalf && Math.abs(cz) < innerHoleHalf) {
            continue;
          }
        }
        const i00 = baseVertex + z * stride + x;
        const i10 = i00 + 1;
        const i01 = i00 + stride;
        const i11 = i01 + 1;
        // Right-handed Y-up counter-clockwise winding when viewed from +Y.
        inds.push(i00, i01, i10, i10, i01, i11);
      }
    }
    ringIndexCounts.push(inds.length);
  }

  return {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(inds),
    ringCount: safeRings,
    gridN: evenN,
    ringIndexCounts,
  };
}

/**
 * Packs eroded heightfield into an rgba32float texture payload:
 * [heightMeters, normalX, normalZ, curvature]
 * Sampled via core-WebGPU unfilterable textureLoad + bilinear math in WGSL.
 */
export function packTerrainFieldTexture(
  heights: Float32Array,
  size: number,
  worldExtentMeters: number,
): Float32Array {
  const out = new Float32Array(size * size * 4);
  const cellScale = Math.max(worldExtentMeters / Math.max(1, size - 1), 1e-4);
  const sample = (x: number, z: number): number => {
    const cx = Math.max(0, Math.min(size - 1, x));
    const cz = Math.max(0, Math.min(size - 1, z));
    return heights[cz * size + cx] ?? 0;
  };

  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const hC = sample(x, z);
      const hL = sample(x - 1, z);
      const hR = sample(x + 1, z);
      const hD = sample(x, z - 1);
      const hU = sample(x, z + 1);

      const dX = (hR - hL) / (2 * cellScale);
      const dZ = (hU - hD) / (2 * cellScale);
      const invLen = 1 / Math.sqrt(dX * dX + 1 + dZ * dZ);
      const nx = -dX * invLen;
      const nz = -dZ * invLen;

      // Positive curvature = ridge/crest, negative = valley/channel.
      const laplacian = (hL + hR + hD + hU - 4 * hC) / (cellScale * cellScale);
      const curvature = clamp(-laplacian * 12, -1, 1);

      const dst = (z * size + x) * 4;
      out[dst + 0] = hC;
      out[dst + 1] = nx;
      out[dst + 2] = nz;
      out[dst + 3] = curvature;
    }
  }
  return out;
}

/** Creates a world-space bilinear height sampler matching the packed terrain bounds. */
export function createTerrainHeightSampler(
  heights: Float32Array,
  size: number,
  meta: TerrainChunkMeta,
): (worldX: number, worldZ: number) => number {
  const minX = meta.bounds.minMeters[0];
  const minZ = meta.bounds.minMeters[2];
  const extentX = Math.max(meta.bounds.maxMeters[0] - minX, 1);
  const extentZ = Math.max(meta.bounds.maxMeters[2] - minZ, 1);
  return (worldX: number, worldZ: number): number => {
    // Wrap seamlessly over tileable terrain region so flying far never hits a flat void.
    const ux = ((((worldX - minX) / extentX) % 1) + 1) % 1;
    const uz = ((((worldZ - minZ) / extentZ) % 1) + 1) % 1;
    const fx = ux * (size - 1);
    const fz = uz * (size - 1);
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const x1 = Math.min(size - 1, x0 + 1);
    const z1 = Math.min(size - 1, z0 + 1);
    const tx = fx - x0;
    const tz = fz - z0;
    const h00 = heights[z0 * size + x0] ?? 0;
    const h10 = heights[z0 * size + x1] ?? h00;
    const h01 = heights[z1 * size + x0] ?? h00;
    const h11 = heights[z1 * size + x1] ?? h00;
    return (
      h00 * (1 - tx) * (1 - tz) +
      h10 * tx * (1 - tz) +
      h01 * (1 - tx) * tz +
      h11 * tx * tz
    );
  };
}
