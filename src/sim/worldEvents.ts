import type { Vec3Tuple } from '../../shared/StateSnapshot';

export type SortieId = 'ocean-strike' | 'sunset-canyon';
export type MissionId = 'm1-ocean-strike' | 'm2-valley-intercept' | 'm3-iron-armada' | 'm4-canyon-showdown';
export type WorldBiome =
  | 'ocean'
  | 'canyon'
  | 'coast'
  | 'archipelago'
  | 'himalaya'
  | 'carrier'
  | 'storm'
  | 'frontier';

export function isWaterBiome(biome: WorldBiome): boolean {
  return biome === 'ocean' || biome === 'coast' || biome === 'archipelago' || biome === 'carrier';
}
export type ControlScheme = 'arcade' | 'sim-inverted';
export type FlightAssistMode = 'manual' | 'auto-level';

export type CrashReason =
  | 'TERRAIN IMPACT'
  | 'OCEAN SPLASHDOWN'
  | 'NAVAL COLLISION'
  | 'MID-AIR COLLISION'
  | 'SHOT DOWN'
  | 'TIME EXPIRED';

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
  | 'mission-complete'
  | 'hit'
  | 'missile-launch'
  | 'agm-launch'
  | 'cannon-shot'
  | 'flare-pop'
  | 'gate-pass'
  | 'sonic-boom'
  | 'warning-missile'
  | 'player-hit'
  | 'water-sink';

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
  /** 0 = floating upright; 0..1 = tilting and sinking below waterline; 1 = removed. */
  sinkProgress?: number | undefined;
  sinkTiltDir?: 1 | -1 | undefined;
  sunkRemoved?: boolean | undefined;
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

export interface AircraftClassSpec {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly speedStat: number;
  readonly agilityStat: number;
  readonly armorStat: number;
  readonly firepowerStat: number;
  readonly engineBonus: number;
  readonly armorBonus: number;
  readonly dmgBonus: number;
  readonly aimBonus: number;
  readonly agmBonus: number;
  readonly defaultLiveryIndex: number;
}

export const AIRCRAFT_CLASSES: readonly AircraftClassSpec[] = [
  {
    id: 'af-22',
    name: 'AF-22 KESTREL',
    role: 'Air Superiority · Balanced',
    speedStat: 88,
    agilityStat: 84,
    armorStat: 78,
    firepowerStat: 82,
    engineBonus: 1.0,
    armorBonus: 1.0,
    dmgBonus: 1.0,
    aimBonus: 0,
    agmBonus: 0,
    defaultLiveryIndex: 0,
  },
  {
    id: 'vf-47',
    name: 'VF-47 DAGGER',
    role: 'Interceptor · Extra AAM',
    speedStat: 95,
    agilityStat: 96,
    armorStat: 66,
    firepowerStat: 80,
    engineBonus: 1.12,
    armorBonus: 0.9,
    dmgBonus: 0.96,
    aimBonus: 2,
    agmBonus: 0,
    defaultLiveryIndex: 1,
  },
  {
    id: 'st-10',
    name: 'ST-10 TITAN',
    role: 'Fleet Attacker · Heavy ASM',
    speedStat: 76,
    agilityStat: 72,
    armorStat: 98,
    firepowerStat: 96,
    engineBonus: 0.94,
    armorBonus: 1.45,
    dmgBonus: 1.32,
    aimBonus: 0,
    agmBonus: 2,
    defaultLiveryIndex: 2,
  },
];

export interface MissionSpec {
  readonly id: MissionId;
  readonly code: string;
  readonly title: string;
  readonly sortie: SortieId;
  readonly biome: WorldBiome;
  readonly timeOfDayHours: number;
  readonly humidity: number;
  readonly turbidity: number;
  readonly atmosphereLabel: string;
  readonly roleLabel: string;
  readonly aiCount: number;
  readonly brief: string;
  readonly unlocksMissionId?: MissionId | undefined;
}

export const MISSION_PRESETS: readonly MissionSpec[] = [
  {
    id: 'm1-ocean-strike',
    code: 'M1',
    title: 'OCEAN STRIKE',
    sortie: 'ocean-strike',
    biome: 'ocean',
    timeOfDayHours: 15.15,
    humidity: 0.56,
    turbidity: 2.2,
    atmosphereLabel: 'Clear Daylight',
    roleLabel: 'Fleet Assault',
    aiCount: 3,
    brief: 'Sink the carrier, 3 destroyers & 2 oil rigs',
    unlocksMissionId: 'm2-valley-intercept',
  },
  {
    id: 'm2-valley-intercept',
    code: 'M2',
    title: 'VALLEY INTERCEPT',
    sortie: 'sunset-canyon',
    biome: 'canyon',
    timeOfDayHours: 17.28,
    humidity: 0.72,
    turbidity: 3.1,
    atmosphereLabel: 'Golden Sunset',
    roleLabel: 'Gate Run + Strike',
    aiCount: 3,
    brief: 'Fly through all 6 canyon gates & hit airbase sites',
    unlocksMissionId: 'm3-iron-armada',
  },
  {
    id: 'm3-iron-armada',
    code: 'M3',
    title: 'IRON ARMADA',
    sortie: 'ocean-strike',
    biome: 'ocean',
    timeOfDayHours: 16.45,
    humidity: 0.88,
    turbidity: 4.3,
    atmosphereLabel: 'Amber Dusk',
    roleLabel: 'Heavy Raid',
    aiCount: 5,
    brief: 'Break a tougher dusk armada guarded by 5 fighters',
    unlocksMissionId: 'm4-canyon-showdown',
  },
  {
    id: 'm4-canyon-showdown',
    code: 'M4',
    title: 'CANYON SHOWDOWN',
    sortie: 'sunset-canyon',
    biome: 'canyon',
    timeOfDayHours: 17.28,
    humidity: 0.50,
    turbidity: 4.8,
    atmosphereLabel: 'Crimson Haze',
    roleLabel: 'Ace Patrol',
    aiCount: 4,
    brief: 'Defeat the 4-jet ace patrol & destroy base sites',
  },
];

export interface HangarProgress {
  credits: number;
  aircraftIndex: number;
  engineLevel: number;
  turnLevel?: number | undefined;
  armorLevel: number;
  weaponsLevel: number;
  countermeasuresLevel?: number | undefined;
  liveryIndex: number;
}

export const LIVERY_PRESETS: readonly { readonly name: string; readonly rgb: readonly [number, number, number]; readonly cost: number }[] = [
  { name: 'Stealth Grey', rgb: [0.30, 0.34, 0.39], cost: 0 },
  { name: 'Pacific Blue', rgb: [0.16, 0.26, 0.41], cost: 0 },
  { name: 'Sunset Ace', rgb: [0.49, 0.22, 0.12], cost: 0 },
  { name: 'Arctic Stealth', rgb: [0.46, 0.50, 0.55], cost: 0 },
  { name: 'Crimson Wing', rgb: [0.48, 0.14, 0.16], cost: 0 },
];
