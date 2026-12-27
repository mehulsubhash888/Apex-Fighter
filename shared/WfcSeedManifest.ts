export type { QualityTier } from './QualityTier';

export const WFC_MANIFEST_SCHEMA_VERSION = 1 as const;

/** Right-handed Y-up position in meters. */
export type WfcVec3Tuple = readonly [x: number, y: number, z: number];

/** Quarter-turn rotations around +Y axis: 0=0°, 1=90°, 2=180°, 3=270°. */
export type WfcRotationStep = 0 | 1 | 2 | 3;

export type WfcTileCategory =
  | 'runway'
  | 'hangar'
  | 'tower'
  | 'radar'
  | 'fuel'
  | 'bunker'
  | 'road'
  | 'perimeter'
  | 'pad'
  | 'empty';

export interface WfcSocketSet {
  readonly posX: string;
  readonly negX: string;
  readonly posZ: string;
  readonly negZ: string;
}

export interface WfcTileRule {
  readonly tileId: string;
  readonly category: WfcTileCategory;
  readonly weight: number;
  readonly sockets: WfcSocketSet;
  readonly supportsInteriorMapping: boolean;
  readonly maxInstances: number | null;
}

export interface InteriorMappingSpec {
  readonly roomDepthMeters: number;
  readonly roomWidthMeters: number;
  readonly roomHeightMeters: number;
  readonly atlasIndex: number;
  readonly emissiveWindowRatio: number;
}

export interface WfcPlacedModule {
  readonly instanceId: string;
  readonly tileId: string;
  readonly category: WfcTileCategory;
  readonly gridX: number;
  readonly gridY: number;
  readonly gridZ: number;
  readonly rotationStep: WfcRotationStep;
  readonly worldPositionMeters: WfcVec3Tuple;
  readonly interior: InteriorMappingSpec | null;
}

export interface WfcSeedManifest {
  readonly schemaVersion: typeof WFC_MANIFEST_SCHEMA_VERSION;
  readonly id: string;
  readonly seed: number;
  readonly revision: number;
  readonly baseName: string;
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly gridDepth: number;
  readonly cellSizeMeters: number;
  readonly worldOriginMeters: WfcVec3Tuple;
  readonly maxBacktracks: number;
  readonly solverAttempts: number;
  readonly solved: boolean;
  readonly tileRules: readonly WfcTileRule[];
  readonly modules: readonly WfcPlacedModule[];
  readonly manifestHash: string;
}
