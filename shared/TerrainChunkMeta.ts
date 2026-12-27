export type { QualityTier } from './QualityTier';

export const TERRAIN_CHUNK_SCHEMA_VERSION = 1 as const;

/** Right-handed Y-up position in meters. */
export type TerrainVec3Tuple = readonly [x: number, y: number, z: number];

export type TerrainMaterialChannel =
  | 'rock'
  | 'scree'
  | 'grass'
  | 'sand'
  | 'snow'
  | 'runway';

export interface TerrainAabb {
  readonly minMeters: TerrainVec3Tuple;
  readonly maxMeters: TerrainVec3Tuple;
}

export interface HydraulicErosionParams {
  readonly iterations: number;
  readonly inertia: number;
  readonly sedimentCapacityFactor: number;
  readonly minSedimentCapacity: number;
  readonly erodeSpeed: number;
  readonly depositSpeed: number;
  readonly evaporateSpeed: number;
  readonly gravityMps2: number;
  readonly dropletRadius: number;
  readonly maxLifetimeSteps: number;
}

export interface ClipmapLodInfo {
  readonly level: number;
  readonly gridSize: number;
  readonly worldExtentMeters: number;
  readonly vertexSpacingMeters: number;
  readonly morphStartMeters: number;
  readonly morphEndMeters: number;
}

export interface SplatLayerMeta {
  readonly channel: TerrainMaterialChannel;
  readonly minAltitudeMeters: number;
  readonly maxAltitudeMeters: number;
  readonly minSlopeRad: number;
  readonly maxSlopeRad: number;
  readonly tilingScaleMeters: number;
}

export interface TerrainChunkMeta {
  readonly schemaVersion: typeof TERRAIN_CHUNK_SCHEMA_VERSION;
  readonly id: string;
  readonly seed: number;
  readonly revision: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly bounds: TerrainAabb;
  readonly clipmap: ClipmapLodInfo;
  readonly erosion: HydraulicErosionParams;
  readonly splatLayers: readonly SplatLayerMeta[];
  readonly heightMinMeters: number;
  readonly heightMaxMeters: number;
  readonly heightfieldHash: string;
  readonly hasWater: boolean;
  readonly waterLevelMeters: number | null;
}
