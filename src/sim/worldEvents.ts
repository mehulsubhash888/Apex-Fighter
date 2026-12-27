import type { Vec3Tuple } from '../../shared/StateSnapshot';

export type SortieId = 'ocean-strike' | 'sunset-canyon';
export type WorldBiome = 'ocean' | 'canyon';
export type ControlScheme = 'arcade' | 'sim-inverted';

export type CrashReason =
  | 'TERRAIN IMPACT'
  | 'OCEAN SPLASHDOWN'
  | 'NAVAL COLLISION'
  | 'MID-AIR COLLISION'
  | 'SHOT DOWN';

export type WarningCode =
  | 'PULL_UP'
  | 'TERRAIN'
  | 'STALL'
  | 'OVER_G'
  | 'CRITICAL_HP'
  | 'MISSILE'
  | 'RWR_LOCK'
  | 'OVERSPEED'
  | 'BINGO_FUEL';

export interface ActiveWarning {
  readonly code: WarningCode;
  readonly label: string;
  readonly priority: 1 | 2;
}

export type WorldEventKind =
  | 'explosion'
  | 'ship-explosion'
  | 'crash'
  | 'splashdown'
  | 'hit'
  | 'missile-launch'
  | 'agm-launch'
  | 'cannon-shot'
  | 'flare-pop'
  | 'gate-pass'
  | 'sonic-boom'
  | 'warning-missile'
  | 'player-hit';

export interface WorldEvent {
  readonly kind: WorldEventKind;
  readonly position: Vec3Tuple;
  readonly intensity: number;
}

export interface SkyGate {
  readonly id: string;
  readonly position: Vec3Tuple;
  readonly radiusMeters: number;
  readonly yawRad: number;
  cleared: boolean;
  readonly order: number;
}

export interface GroundTarget {
  readonly id: string;
  readonly kind: 'fuel' | 'radar' | 'carrier' | 'destroyer' | 'oilrig';
  readonly position: [number, number, number];
  headingRad: number;
  readonly speedMps: number;
  readonly hitRadiusMeters: number;
  health: number;
  readonly maxHealth: number;
  alive: boolean;
  burning: boolean;
  smokeTimer: number;
  aaCooldownSec: number;
}

export interface TracerBolt {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  lifeSec: number;
  fromPlayer: boolean;
}

export interface HangarProgress {
  credits: number;
  engineLevel: number;
  armorLevel: number;
  weaponsLevel: number;
  liveryIndex: 0 | 1 | 2;
}

export const LIVERY_PRESETS: readonly { readonly name: string; readonly rgb: readonly [number, number, number]; readonly cost: number }[] = [
  { name: 'Raptor Grey', rgb: [0.36, 0.40, 0.46], cost: 0 },
  { name: 'Pacific Blue', rgb: [0.18, 0.30, 0.48], cost: 800 },
  { name: 'Sunset Ace', rgb: [0.60, 0.26, 0.14], cost: 1600 },
];
