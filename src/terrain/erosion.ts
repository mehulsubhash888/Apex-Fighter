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
  { channel: 'sand', minAltitudeMeters: -20, maxAltitudeMeters: 45, minSlopeRad: 0, maxSlopeRad: 0.45, tilingScaleMeters: 16 },
  { channel: 'grass', minAltitudeMeters: 25, maxAltitudeMeters: 280, minSlopeRad: 0, maxSlopeRad: 0.62, tilingScaleMeters: 24 },
  { channel: 'scree', minAltitudeMeters: 140, maxAltitudeMeters: 620, minSlopeRad: 0.42, maxSlopeRad: 1.05, tilingScaleMeters: 18 },
  { channel: 'rock', minAltitudeMeters: 0, maxAltitudeMeters: 1400, minSlopeRad: 0.52, maxSlopeRad: Math.PI * 0.5, tilingScaleMeters: 20 },
  { channel: 'snow', minAltitudeMeters: 520, maxAltitudeMeters: 1400, minSlopeRad: 0, maxSlopeRad: 0.72, tilingScaleMeters: 30 },
  { channel: 'runway', minAltitudeMeters: -5, maxAltitudeMeters: 5, minSlopeRad: 0, maxSlopeRad: 0.05, tilingScaleMeters: 12 },
];

export interface ErodedTerrainResult {
  readonly size: number;
  readonly heights: Float32Array;
  readonly meta: TerrainChunkMeta;
  sampleHeight(worldX: number, worldZ: number): number;
}

function hash2iPeriodic(ix: number, iz: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const pz = ((iz % period) + period) % period;
  let h = (Math.imul(px, 374761393) + Math.imul(pz, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function periodicValueNoise2D(nx: number, nz: number, period: number, seed: number): number {
  const x = nx * period;
  const z = nz * period;
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2iPeriodic(x0, z0, period, seed);
  const b = hash2iPeriodic(x0 + 1, z0, period, seed);
  const c = hash2iPeriodic(x0, z0 + 1, period, seed);
  const d = hash2iPeriodic(x0 + 1, z0 + 1, period, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Dramatic rocky archipelago islands rising out of a wide cerulean ocean (waterLevel = 90 m). */
function fbmOceanArchipelago(nx: number, nz: number, seed: number): number {
  let amp = 0.52;
  let period = 3;
  let sum = 0;
  let norm = 0;
  for (let oct = 0; oct < 5; oct++) {
    const n = periodicValueNoise2D(nx, nz, period, seed + oct * 103);
    const ridge = 1.0 - Math.abs(2.0 * n - 1.0);
    sum += (0.55 * n + 0.45 * ridge * ridge) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  const f = sum / Math.max(norm, 1e-5);
  // Hand-placed volcanic island silhouettes framing the naval sea basin straight ahead.
  const px = (nx - 0.5) * 4096;
  const pz = (nz - 0.5) * 4096;
  const islandBump = (cx: number, cz: number, rad: number, height: number): number => {
    const dx = px - cx;
    const dz = pz - cz;
    const d = Math.sqrt(dx * dx + dz * dz) / rad;
    if (d >= 1.0) return 0;
    return Math.pow(1 - d * d, 1.8) * height;
  };
  const i1 = islandBump(-420, -1350, 520, 310);
  const i2 = islandBump(560, -1480, 440, 240);
  const i3 = islandBump(-1280, -680, 560, 340);
  const i4 = islandBump(1360, -480, 480, 260);
  const i5 = islandBump(60, -1620, 360, 175);
  const seaFloor = 45 + f * 36;
  const peaks = Math.max(i1, i2, i3, i4, i5) * (0.68 + 0.55 * f);
  return clamp(seaFloor + peaks, 28, 480);
}

/**
 * Dramatic seamless Alpine ridged multifractal heightfield with carved U-shaped central
 * glacial valley (running north-south along x=0) framed by towering 900m+ jagged granite peaks!
 */
function fbmAlpineValley(nx: number, nz: number, seed: number): number {
  // Periodic ridged multifractal (razor-sharp alpine spines!).
  let amp = 0.52;
  let period = 4;
  let weight = 1.0;
  let sum = 0;
  let norm = 0;
  for (let oct = 0; oct < 6; oct++) {
    const n = periodicValueNoise2D(nx, nz, period, seed + oct * 131);
    let signal = 1.0 - Math.abs(2.0 * n - 1.0);
    signal *= signal;
    signal *= weight;
    weight = clamp(signal * 1.85, 0.25, 1.0);
    sum += signal * amp;
    norm += amp;
    amp *= 0.52;
    period *= 2;
  }
  const ridgeMountain = sum / Math.max(norm, 1e-5);

  // Rolling meadow detail for the valley floor.
  const floorNoise =
    periodicValueNoise2D(nx, nz, 5, seed + 701) * 0.65 +
    periodicValueNoise2D(nx, nz, 12, seed + 907) * 0.35;

  // Periodic east-west canyon corridor profile (cos wave ensures exact tile wrap at nx=0/1!).
  const canyonDist = Math.abs(Math.sin((nx - 0.5) * Math.PI)); // 0 along center valley, 1 at side walls!
  const wallMask = smoothstep(0.11, 0.52, canyonDist);
  const toweringPeak = 85 + ridgeMountain * 880 * (0.28 + 0.92 * wallMask) + wallMask * 280;
  const valleyMeadow = 72 + floorNoise * 48;

  // Blend soaring side peaks smoothly into lush central valley floor (plus distant ridge amphitheater!).
  const endWall = smoothstep(0.32, 0.50, Math.abs(Math.sin((nz - 0.08) * Math.PI)));
  const h = valleyMeadow * (1 - wallMask) + toweringPeak * wallMask + endWall * ridgeMountain * 220;
  return clamp(h, 15, 1250);
}

function sampleHeightAndGradient(
  heights: Float32Array,
  size: number,
  px: number,
  pz: number,
  periodic = false,
): { readonly h: number; readonly gx: number; readonly gz: number } {
  let cx: number;
  let cz: number;
  let cx1: number;
  let cz1: number;
  let u: number;
  let v: number;
  if (periodic) {
    const fx = ((px % size) + size) % size;
    const fz = ((pz % size) + size) % size;
    cx = Math.floor(fx);
    cz = Math.floor(fz);
    cx1 = (cx + 1) % size;
    cz1 = (cz + 1) % size;
    u = fx - cx;
    v = fz - cz;
  } else {
    cx = Math.max(0, Math.min(size - 2, Math.floor(px)));
    cz = Math.max(0, Math.min(size - 2, Math.floor(pz)));
    cx1 = cx + 1;
    cz1 = cz + 1;
    u = clamp(px - cx, 0, 1);
    v = clamp(pz - cz, 0, 1);
  }
  const h00 = heights[cz * size + cx] ?? 0;
  const h10 = heights[cz * size + cx1] ?? h00;
  const h01 = heights[cz1 * size + cx] ?? h00;
  const h11 = heights[cz1 * size + cx1] ?? h00;
  const gx = (h10 - h00) * (1 - v) + (h11 - h01) * v;
  const gz = (h01 - h00) * (1 - u) + (h11 - h10) * u;
  const h = h00 * (1 - u) * (1 - v) + h10 * u * (1 - v) + h01 * (1 - u) * v + h11 * u * v;
  return { h, gx, gz };
}

export function flattenAirbasePlateau(
  heights: Float32Array,
  size: number,
  worldExtentMeters: number,
  originX: number,
  originZ: number,
  centerWorldX: number,
  centerWorldZ: number,
  halfWidthMeters: number,
  halfDepthMeters: number,
  blendMarginMeters: number,
  plateauHeightMeters = 96,
): void {
  const cellScale = worldExtentMeters / Math.max(1, size - 1);
  const margin = Math.max(blendMarginMeters, 1);
  for (let z = 0; z < size; z++) {
    const wz = originZ + z * cellScale;
    const dz = Math.max(0, Math.abs(wz - centerWorldZ) - halfDepthMeters);
    for (let x = 0; x < size; x++) {
      const wx = originX + x * cellScale;
      const dx = Math.max(0, Math.abs(wx - centerWorldX) - halfWidthMeters);
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist >= margin) continue;
      const blend = 1 - smoothstep(0, margin, dist);
      const idx = z * size + x;
      const cur = heights[idx] ?? plateauHeightMeters;
      heights[idx] = cur + (plateauHeightMeters - cur) * blend;
    }
  }
}

export function generateErodedTerrainChunk(options: {
  readonly id: string;
  readonly seed: number;
  readonly revision: number;
  readonly size: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly worldExtentMeters: number;
  readonly biome?: 'ocean' | 'canyon' | undefined;
  readonly erosion?: HydraulicErosionParams | undefined;
  readonly airbasePlateau?: {
    readonly centerX: number;
    readonly centerZ: number;
    readonly halfWidthMeters: number;
    readonly halfDepthMeters: number;
    readonly blendMarginMeters: number;
    readonly heightMeters: number;
  } | undefined;
}): ErodedTerrainResult {
  const biome = options.biome ?? 'canyon';
  const size = Math.max(16, Math.min(512, Math.floor(options.size)));
  const erosion = options.erosion ?? DEFAULT_EROSION_PARAMS;
  const heights = new Float32Array(size * size);
  const cellScale = options.worldExtentMeters / Math.max(1, size - 1);

  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const nx = x / Math.max(1, size - 1) + options.chunkX;
      const nz = z / Math.max(1, size - 1) + options.chunkZ;
      heights[z * size + x] = biome === 'ocean'
        ? fbmOceanArchipelago(nx, nz, options.seed)
        : fbmAlpineValley(nx, nz, options.seed);
    }
  }

  const rng = createSeededRng(options.seed ^ 0x9e3779b9);
  const radius = Math.max(1, Math.min(6, Math.floor(erosion.dropletRadius)));
  const inertia = clamp(erosion.inertia, 0, 0.99);
  const maxSteps = Math.max(1, Math.min(256, Math.floor(erosion.maxLifetimeSteps)));
  const iterations = Math.max(0, Math.min(200000, Math.floor(erosion.iterations)));
  const minHClamp = 0;
  const maxHClamp = 1400;

  const brushOffsets: { dx: number; dz: number; w: number }[] = [];
  let wSum = 0;
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist <= radius) {
        const w = Math.max(0, radius - dist);
        if (w > 0) { brushOffsets.push({ dx, dz, w }); wSum += w; }
      }
    }
  }
  if (wSum > 0) for (const b of brushOffsets) b.w /= wSum;

  for (let iter = 0; iter < iterations; iter++) {
    let posX = rng.range(0, size - 0.001);
    let posZ = rng.range(0, size - 0.001);
    let dirX = 0; let dirZ = 0; let speed = 1.0; let water = 1.0; let sediment = 0.0;

    for (let step = 0; step < maxSteps; step++) {
      const nodeX = Math.floor(posX); const nodeZ = Math.floor(posZ);
      const ox = posX - nodeX; const oz = posZ - nodeZ;
      const sample = sampleHeightAndGradient(heights, size, posX, posZ, true);
      dirX = dirX * inertia - sample.gx * (1 - inertia);
      dirZ = dirZ * inertia - sample.gz * (1 - inertia);
      const dirLen = Math.sqrt(dirX * dirX + dirZ * dirZ);
      if (dirLen < 1e-6 || !Number.isFinite(dirLen)) {
        const angle = rng.range(0, Math.PI * 2);
        dirX = Math.cos(angle); dirZ = Math.sin(angle);
      } else { dirX /= dirLen; dirZ /= dirLen; }

      const nextX = ((posX + dirX) % size + size) % size;
      const nextZ = ((posZ + dirZ) % size + size) % size;
      const newSample = sampleHeightAndGradient(heights, size, nextX, nextZ, true);
      const deltaHeight = newSample.h - sample.h;
      const capacity = Math.max(-deltaHeight * speed * water * erosion.sedimentCapacityFactor, erosion.minSedimentCapacity);

      if (sediment > capacity || deltaHeight > 0) {
        const deposit = deltaHeight > 0 ? Math.min(deltaHeight, sediment) : (sediment - capacity) * erosion.depositSpeed;
        sediment = Math.max(0, sediment - deposit);
        const nx0 = ((nodeX % size) + size) % size;
        const nz0 = ((nodeZ % size) + size) % size;
        const nx1 = (nx0 + 1) % size;
        const nz1 = (nz0 + 1) % size;
        const i00 = nz0 * size + nx0;
        const i10 = nz0 * size + nx1;
        const i01 = nz1 * size + nx0;
        const i11 = nz1 * size + nx1;
        heights[i00] = clamp((heights[i00] ?? 0) + deposit * (1 - ox) * (1 - oz), minHClamp, maxHClamp);
        heights[i10] = clamp((heights[i10] ?? 0) + deposit * ox * (1 - oz), minHClamp, maxHClamp);
        heights[i01] = clamp((heights[i01] ?? 0) + deposit * (1 - ox) * oz, minHClamp, maxHClamp);
        heights[i11] = clamp((heights[i11] ?? 0) + deposit * ox * oz, minHClamp, maxHClamp);
      } else {
        const amountToErode = Math.min((capacity - sediment) * erosion.erodeSpeed, -deltaHeight);
        let erodedTotal = 0;
        for (const b of brushOffsets) {
          const bx = (((nodeX + b.dx) % size) + size) % size;
          const bz = (((nodeZ + b.dz) % size) + size) % size;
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
      posX = nextX; posZ = nextZ;
    }
  }

  const originX = (options.chunkX - 0.5) * options.worldExtentMeters;
  const originZ = (options.chunkZ - 0.5) * options.worldExtentMeters;

  // Enforce exact periodic edge wrap after erosion.
  for (let i = 0; i < size; i++) {
    const rowEdge = ((heights[i * size] ?? 0) + (heights[i * size + (size - 1)] ?? 0)) * 0.5;
    heights[i * size] = rowEdge;
    heights[i * size + (size - 1)] = rowEdge;
  }
  for (let i = 0; i < size; i++) {
    const colEdge = ((heights[i] ?? 0) + (heights[(size - 1) * size + i] ?? 0)) * 0.5;
    heights[i] = colEdge;
    heights[(size - 1) * size + i] = colEdge;
  }

  if (options.airbasePlateau) {
    const p = options.airbasePlateau;
    flattenAirbasePlateau(
      heights, size, options.worldExtentMeters, originX, originZ,
      p.centerX, p.centerZ, p.halfWidthMeters, p.halfDepthMeters, p.blendMarginMeters, p.heightMeters,
    );
  }

  let hMin = Infinity; let hMax = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    const h = clamp(heights[i] ?? 0, minHClamp, maxHClamp);
    heights[i] = h;
    if (h < hMin) hMin = h;
    if (h > hMax) hMax = h;
  }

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
    hasWater: biome === 'ocean',
    waterLevelMeters: biome === 'ocean' ? 90 : null,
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

export function computeClipmapLodInfo(level: number, gridSize: number, baseExtentMeters: number): ClipmapLodInfo {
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

export function snapClipmapCenter(coordMeters: number, vertexSpacingMeters: number): number {
  const snapStep = Math.max(2 * vertexSpacingMeters, 1e-4);
  return Math.round(coordMeters / snapStep) * snapStep;
}

export function computeClipmapMorphFactor(distanceMeters: number, lod: ClipmapLodInfo): number {
  return smoothstep(lod.morphStartMeters, lod.morphEndMeters, distanceMeters);
}

export function computeSplatWeights(
  altitudeMeters: number,
  slopeRad: number,
  isRunway = false,
): Record<TerrainMaterialChannel, number> {
  if (isRunway) return { sand: 0, grass: 0, scree: 0, rock: 0, snow: 0, runway: 1 };
  const slope = clamp(slopeRad, 0, Math.PI * 0.5);
  const sand = (1 - smoothstep(18, 52, altitudeMeters)) * (1 - smoothstep(0.28, 0.5, slope));
  const grass = smoothstep(10, 48, altitudeMeters) * (1 - smoothstep(230, 340, altitudeMeters)) * (1 - smoothstep(0.35, 0.65, slope));
  const scree = smoothstep(0.32, 0.56, slope) * (1 - smoothstep(0.75, 1.08, slope)) * smoothstep(90, 220, altitudeMeters);
  const rock = smoothstep(0.50, 0.85, slope) + 0.14 * smoothstep(240, 560, altitudeMeters);
  const snow = smoothstep(540, 740, altitudeMeters) * (1 - smoothstep(0.45, 0.78, slope));
  const total = sand + grass + scree + rock + snow;
  if (total < 1e-6) return { sand: 0, grass: 0, scree: 0, rock: 1, snow: 0, runway: 0 };
  const inv = 1 / total;
  return { sand: sand * inv, grass: grass * inv, scree: scree * inv, rock: rock * inv, snow: snow * inv, runway: 0 };
}
