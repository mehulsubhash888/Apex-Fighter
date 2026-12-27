import {
  TERRAIN_CHUNK_SCHEMA_VERSION,
  type ClipmapLodInfo,
  type HydraulicErosionParams,
  type SplatLayerMeta,
  type TerrainChunkMeta,
  type TerrainMaterialChannel,
} from '../../shared/TerrainChunkMeta';
import { createSeededRng, hashFloat32Array } from '../math/prng';
import { clamp, smoothstep } from '../math/quat';

export const DEFAULT_EROSION_PARAMS: HydraulicErosionParams = {
  iterations: 6000,
  inertia: 0.08,
  sedimentCapacityFactor: 4.0,
  minSedimentCapacity: 0.01,
  erodeSpeed: 0.3,
  depositSpeed: 0.3,
  evaporateSpeed: 0.02,
  gravityMps2: 9.80665,
  dropletRadius: 3,
  maxLifetimeSteps: 40,
};

export const DEFAULT_SPLAT_LAYERS: readonly SplatLayerMeta[] = [
  {
    channel: 'sand',
    minAltitudeMeters: -20,
    maxAltitudeMeters: 45,
    minSlopeRad: 0,
    maxSlopeRad: 0.45,
    tilingScaleMeters: 16,
  },
  {
    channel: 'grass',
    minAltitudeMeters: 25,
    maxAltitudeMeters: 240,
    minSlopeRad: 0,
    maxSlopeRad: 0.62,
    tilingScaleMeters: 24,
  },
  {
    channel: 'scree',
    minAltitudeMeters: 80,
    maxAltitudeMeters: 420,
    minSlopeRad: 0.42,
    maxSlopeRad: 1.05,
    tilingScaleMeters: 18,
  },
  {
    channel: 'rock',
    minAltitudeMeters: 0,
    maxAltitudeMeters: 1200,
    minSlopeRad: 0.6,
    maxSlopeRad: Math.PI * 0.5,
    tilingScaleMeters: 20,
  },
  {
    channel: 'snow',
    minAltitudeMeters: 280,
    maxAltitudeMeters: 1200,
    minSlopeRad: 0,
    maxSlopeRad: 0.72,
    tilingScaleMeters: 30,
  },
  {
    channel: 'runway',
    minAltitudeMeters: -5,
    maxAltitudeMeters: 5,
    minSlopeRad: 0,
    maxSlopeRad: 0.05,
    tilingScaleMeters: 12,
  },
];

export interface ErodedTerrainResult {
  readonly size: number;
  readonly heights: Float32Array;
  readonly meta: TerrainChunkMeta;
  sampleHeight(worldX: number, worldZ: number): number;
}

function hash2i(ix: number, iz: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2i(x0, z0, seed);
  const b = hash2i(x0 + 1, z0, seed);
  const c = hash2i(x0, z0 + 1, seed);
  const d = hash2i(x0 + 1, z0 + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbmHeight(nx: number, nz: number, seed: number): number {
  let amp = 0.52;
  let freq = 2.6;
  let sum = 0;
  let norm = 0;
  for (let oct = 0; oct < 5; oct++) {
    sum += valueNoise2D(nx * freq, nz * freq, seed + oct * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  const ridge = 1 - Math.abs(2 * (sum / Math.max(norm, 1e-5)) - 1);
  return clamp((0.55 * (sum / Math.max(norm, 1e-5)) + 0.45 * ridge * ridge) * 460 - 15, -25, 620);
}

function sampleHeightAndGradient(
  heights: Float32Array,
  size: number,
  px: number,
  pz: number,
): { readonly h: number; readonly gx: number; readonly gz: number } {
  const cx = Math.max(0, Math.min(size - 2, Math.floor(px)));
  const cz = Math.max(0, Math.min(size - 2, Math.floor(pz)));
  const u = clamp(px - cx, 0, 1);
  const v = clamp(pz - cz, 0, 1);

  const i00 = cz * size + cx;
  const h00 = heights[i00] ?? 0;
  const h10 = heights[i00 + 1] ?? h00;
  const h01 = heights[i00 + size] ?? h00;
  const h11 = heights[i00 + size + 1] ?? h00;

  const gx = (h10 - h00) * (1 - v) + (h11 - h01) * v;
  const gz = (h01 - h00) * (1 - u) + (h11 - h10) * u;
  const h = h00 * (1 - u) * (1 - v) + h10 * u * (1 - v) + h01 * (1 - u) * v + h11 * u * v;
  return { h, gx, gz };
}

/** Deterministic droplet Hydraulic Erosion over a seeded fBM base heightfield. */
export function generateErodedTerrainChunk(options: {
  readonly id: string;
  readonly seed: number;
  readonly revision: number;
  readonly size: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly worldExtentMeters: number;
  readonly erosion?: HydraulicErosionParams | undefined;
}): ErodedTerrainResult {
  const size = Math.max(16, Math.min(256, Math.floor(options.size)));
  const erosion = options.erosion ?? DEFAULT_EROSION_PARAMS;
  const heights = new Float32Array(size * size);
  const cellScale = options.worldExtentMeters / Math.max(1, size - 1);

  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const nx = x / Math.max(1, size - 1) + options.chunkX;
      const nz = z / Math.max(1, size - 1) + options.chunkZ;
      heights[z * size + x] = fbmHeight(nx, nz, options.seed);
    }
  }

  const rng = createSeededRng(options.seed ^ 0x9e3779b9);
  const radius = Math.max(1, Math.min(6, Math.floor(erosion.dropletRadius)));
  const inertia = clamp(erosion.inertia, 0, 0.99);
  const maxSteps = Math.max(1, Math.min(256, Math.floor(erosion.maxLifetimeSteps)));
  const iterations = Math.max(0, Math.min(200000, Math.floor(erosion.iterations)));
  const minHClamp = -60;
  const maxHClamp = 900;

  // Precompute normalized brush offsets for sediment erosion.
  const brushOffsets: { dx: number; dz: number; w: number }[] = [];
  let wSum = 0;
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist <= radius) {
        const w = Math.max(0, radius - dist);
        if (w > 0) {
          brushOffsets.push({ dx, dz, w });
          wSum += w;
        }
      }
    }
  }
  if (wSum > 0) {
    for (const b of brushOffsets) b.w /= wSum;
  }

  for (let iter = 0; iter < iterations; iter++) {
    let posX = rng.range(1, size - 2);
    let posZ = rng.range(1, size - 2);
    let dirX = 0;
    let dirZ = 0;
    let speed = 1.0;
    let water = 1.0;
    let sediment = 0.0;

    for (let step = 0; step < maxSteps; step++) {
      const nodeX = Math.floor(posX);
      const nodeZ = Math.floor(posZ);
      const cellOffsetX = posX - nodeX;
      const cellOffsetZ = posZ - nodeZ;

      const sample = sampleHeightAndGradient(heights, size, posX, posZ);
      dirX = dirX * inertia - sample.gx * (1 - inertia);
      dirZ = dirZ * inertia - sample.gz * (1 - inertia);
      const dirLen = Math.sqrt(dirX * dirX + dirZ * dirZ);
      if (dirLen < 1e-6 || !Number.isFinite(dirLen)) {
        const angle = rng.range(0, Math.PI * 2);
        dirX = Math.cos(angle);
        dirZ = Math.sin(angle);
      } else {
        dirX /= dirLen;
        dirZ /= dirLen;
      }

      const nextX = posX + dirX;
      const nextZ = posZ + dirZ;
      if (nextX < 1 || nextX >= size - 2 || nextZ < 1 || nextZ >= size - 2) {
        break;
      }

      const newSample = sampleHeightAndGradient(heights, size, nextX, nextZ);
      const deltaHeight = newSample.h - sample.h;
      const capacity = Math.max(
        -deltaHeight * speed * water * erosion.sedimentCapacityFactor,
        erosion.minSedimentCapacity,
      );

      if (sediment > capacity || deltaHeight > 0) {
        const deposit =
          deltaHeight > 0
            ? Math.min(deltaHeight, sediment)
            : (sediment - capacity) * erosion.depositSpeed;
        sediment = Math.max(0, sediment - deposit);
        const i00 = nodeZ * size + nodeX;
        heights[i00] = clamp(
          (heights[i00] ?? 0) + deposit * (1 - cellOffsetX) * (1 - cellOffsetZ),
          minHClamp,
          maxHClamp,
        );
        heights[i00 + 1] = clamp(
          (heights[i00 + 1] ?? 0) + deposit * cellOffsetX * (1 - cellOffsetZ),
          minHClamp,
          maxHClamp,
        );
        heights[i00 + size] = clamp(
          (heights[i00 + size] ?? 0) + deposit * (1 - cellOffsetX) * cellOffsetZ,
          minHClamp,
          maxHClamp,
        );
        heights[i00 + size + 1] = clamp(
          (heights[i00 + size + 1] ?? 0) + deposit * cellOffsetX * cellOffsetZ,
          minHClamp,
          maxHClamp,
        );
      } else {
        const amountToErode = Math.min(
          (capacity - sediment) * erosion.erodeSpeed,
          -deltaHeight,
        );
        let erodedTotal = 0;
        for (const b of brushOffsets) {
          const bx = nodeX + b.dx;
          const bz = nodeZ + b.dz;
          if (bx < 0 || bx >= size || bz < 0 || bz >= size) continue;
          const idx = bz * size + bx;
          const cur = heights[idx] ?? 0;
          const delta = Math.max(0, Math.min(amountToErode * b.w, cur - minHClamp));
          heights[idx] = clamp(cur - delta, minHClamp, maxHClamp);
          erodedTotal += delta;
        }
        sediment += erodedTotal;
      }

      speed = Math.sqrt(Math.max(0.01, speed * speed - deltaHeight * erosion.gravityMps2));
      water *= clamp(1 - erosion.evaporateSpeed, 0.01, 1);
      posX = nextX;
      posZ = nextZ;
    }
  }

  let hMin = Infinity;
  let hMax = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    const h = clamp(heights[i] ?? 0, minHClamp, maxHClamp);
    heights[i] = h;
    if (h < hMin) hMin = h;
    if (h > hMax) hMax = h;
  }

  const originX = (options.chunkX - 0.5) * options.worldExtentMeters;
  const originZ = (options.chunkZ - 0.5) * options.worldExtentMeters;
  const clipmap = computeClipmapLodInfo(0, size, options.worldExtentMeters);
  const meta: TerrainChunkMeta = {
    schemaVersion: TERRAIN_CHUNK_SCHEMA_VERSION,
    id: options.id,
    seed: options.seed,
    revision: options.revision,
    chunkX: options.chunkX,
    chunkZ: options.chunkZ,
    bounds: {
      minMeters: [originX, hMin, originZ],
      maxMeters: [originX + options.worldExtentMeters, hMax, originZ + options.worldExtentMeters],
    },
    clipmap,
    erosion,
    splatLayers: DEFAULT_SPLAT_LAYERS,
    heightMinMeters: hMin,
    heightMaxMeters: hMax,
    heightfieldHash: hashFloat32Array(heights),
    hasWater: hMin < 0,
    waterLevelMeters: hMin < 0 ? 0 : null,
  };

  return {
    size,
    heights,
    meta,
    sampleHeight(worldX: number, worldZ: number): number {
      const gx = clamp((worldX - originX) / Math.max(cellScale, 1e-4), 0, size - 1.001);
      const gz = clamp((worldZ - originZ) / Math.max(cellScale, 1e-4), 0, size - 1.001);
      return sampleHeightAndGradient(heights, size, gx, gz).h;
    },
  };
}

/** Computes Geometry Clipmap LOD parameters for ring snapping and morph transitions. */
export function computeClipmapLodInfo(
  level: number,
  gridSize: number,
  baseExtentMeters: number,
): ClipmapLodInfo {
  const safeLevel = Math.max(0, Math.floor(level));
  const safeGrid = Math.max(8, Math.floor(gridSize));
  const scale = 1 << safeLevel;
  const worldExtentMeters = baseExtentMeters * scale;
  const vertexSpacingMeters = worldExtentMeters / Math.max(1, safeGrid - 1);
  return {
    level: safeLevel,
    gridSize: safeGrid,
    worldExtentMeters,
    vertexSpacingMeters,
    morphStartMeters: worldExtentMeters * 0.36,
    morphEndMeters: worldExtentMeters * 0.48,
  };
}

/** Snaps a Geometry Clipmap ring center to multiples of its coarse grid spacing (2 * vertexSpacing). */
export function snapClipmapCenter(
  coordMeters: number,
  vertexSpacingMeters: number,
): number {
  const snapStep = Math.max(2 * vertexSpacingMeters, 1e-4);
  return Math.round(coordMeters / snapStep) * snapStep;
}

/** Morph factor in [0, 1] between fine and coarse Geometry Clipmap heights. */
export function computeClipmapMorphFactor(
  distanceMeters: number,
  lod: ClipmapLodInfo,
): number {
  return smoothstep(lod.morphStartMeters, lod.morphEndMeters, distanceMeters);
}

/** Computes normalized Texture Splatting weights summing strictly to 1.0. */
export function computeSplatWeights(
  altitudeMeters: number,
  slopeRad: number,
  isRunway = false,
): Record<TerrainMaterialChannel, number> {
  if (isRunway) {
    return { sand: 0, grass: 0, scree: 0, rock: 0, snow: 0, runway: 1 };
  }
  const slope = clamp(slopeRad, 0, Math.PI * 0.5);
  const sand =
    (1 - smoothstep(18, 52, altitudeMeters)) * (1 - smoothstep(0.28, 0.5, slope));
  const grass =
    smoothstep(10, 48, altitudeMeters) *
    (1 - smoothstep(180, 265, altitudeMeters)) *
    (1 - smoothstep(0.35, 0.65, slope));
  const scree =
    smoothstep(0.35, 0.58, slope) *
    (1 - smoothstep(0.75, 1.05, slope)) *
    smoothstep(40, 120, altitudeMeters);
  const rock = smoothstep(0.55, 0.88, slope) + 0.08 * smoothstep(140, 320, altitudeMeters);
  const snow = smoothstep(255, 340, altitudeMeters) * (1 - smoothstep(0.5, 0.8, slope));

  const total = sand + grass + scree + rock + snow;
  if (total < 1e-6) {
    return { sand: 0, grass: 0, scree: 0, rock: 1, snow: 0, runway: 0 };
  }
  const inv = 1 / total;
  return {
    sand: sand * inv,
    grass: grass * inv,
    scree: scree * inv,
    rock: rock * inv,
    snow: snow * inv,
    runway: 0,
  };
}
