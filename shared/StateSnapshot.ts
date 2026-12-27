export type { QualityTier } from './QualityTier';

export const STATE_SNAPSHOT_SCHEMA_VERSION = 1 as const;

/** Right-handed Y-up vector in meters (or m/s / rad/s per field name). */
export type Vec3Tuple = readonly [x: number, y: number, z: number];

/** Scalar-last unit quaternion [x, y, z, w] for 6-DOF attitude (no Euler storage). */
export type QuatTuple = readonly [x: number, y: number, z: number, w: number];

export type SimulationMode = 'solo-offline' | 'multiplayer-shard';

export type EntityKind = 'jet' | 'missile' | 'countermeasure' | 'drone';

export interface VfxState {
  readonly wingtipVortexIntensity: number;
  readonly shockDiamondIntensity: number;
  readonly shockDiamondFrequency: number;
  readonly afterburner: boolean;
  readonly vaporConeIntensity: number;
  readonly mach: number;
  readonly angleOfAttackRad: number;
}

export interface AtmosphereState {
  /** Normalized world vector pointing toward the sun. */
  readonly sunDirection: Vec3Tuple;
  readonly timeOfDayHours: number;
  readonly turbidity: number;
  readonly humidity: number;
}

export interface EntityState {
  readonly id: string;
  readonly ownerId: string;
  readonly kind: EntityKind;
  readonly positionMeters: Vec3Tuple;
  readonly velocityMps: Vec3Tuple;
  readonly orientationQuat: QuatTuple;
  readonly angularVelocityRadPerSec: Vec3Tuple;
  readonly throttle: number;
  readonly health: number;
  readonly alive: boolean;
  readonly vfx: VfxState;
}

export interface StateSnapshot {
  readonly schemaVersion: typeof STATE_SNAPSHOT_SCHEMA_VERSION;
  readonly id: string;
  readonly seed: number;
  readonly mode: SimulationMode;
  readonly shardId: string | null;
  readonly tick: number;
  readonly simTimeSec: number;
  readonly fixedDtSec: number;
  readonly lastProcessedInputSeq: number | null;
  readonly terrainRevision: number;
  readonly wfcRevision: number;
  readonly atmosphere: AtmosphereState;
  readonly entities: readonly EntityState[];
}
