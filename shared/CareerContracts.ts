import type { Vec3Tuple } from './StateSnapshot';

export const CAREER_SCHEMA_VERSION = 1 as const;
export const CAREER_STAGE_COUNT = 6 as const;
export const LEVELS_PER_STAGE = 10 as const;
export const CAREER_TOTAL_LEVELS = 60 as const;

export type StageId =
  | 'stage-1'
  | 'stage-2'
  | 'stage-3'
  | 'stage-4'
  | 'stage-5'
  | 'stage-6';

export type CareerActivityType =
  | 'departure'
  | 'gates'
  | 'timed-route'
  | 'strike'
  | 'intercept'
  | 'endurance'
  | 'exploration'
  | 'precision'
  | 'mixed'
  | 'boss';

export type DepartureSceneKind =
  | 'seaside-runway'
  | 'island-airfield'
  | 'mountain-runway'
  | 'carrier-deck'
  | 'storm-climb'
  | 'advanced-airfield';

export interface CareerDifficultyParams {
  /** Normalized progression index (roughly 1.0 at S1 L1 up to ~10.0 at S6 L10). */
  readonly index: number;
  readonly enemyCount: number;
  readonly enemyHpScale: number;
  readonly enemyFireCooldownSec: number;
  readonly gateCount: number;
  readonly gateRadiusMeters: number;
  readonly targetCount: number;
  /** Optional timer target for timed-route / boss / endurance clarity (s). */
  readonly timeLimitSec: number | null;
  /** Required airborne hold duration for endurance missions (s). */
  readonly enduranceSec: number | null;
  /** Crosswind gust strength for storm/high-altitude levels (0 = calm). */
  readonly windStrength: number;
  /** Checkpoint gate indices (1-based) granting partial hull & ammo refresh. */
  readonly checkpointGates: readonly number[];
}

export interface CareerBossSpec {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly title: string;
  readonly introText: string;
  readonly accentHex: string;
  readonly maxHealth: number;
  readonly phaseCount: 3 | 4;
  readonly phaseNames: readonly string[];
  readonly escortCount: number;
  readonly isFinalBoss: boolean;
}

export type CareerBiome =
  | 'ocean'
  | 'canyon'
  | 'coast'
  | 'archipelago'
  | 'himalaya'
  | 'carrier'
  | 'storm'
  | 'frontier';

export interface CareerStageSpec {
  readonly id: StageId;
  readonly number: 1 | 2 | 3 | 4 | 5 | 6;
  readonly name: string;
  readonly shortName: string;
  readonly levelStart: number;
  readonly levelEnd: number;
  readonly biome: CareerBiome;
  readonly sortie: 'ocean-strike' | 'sunset-canyon';
  readonly timeOfDayHours: number;
  readonly humidity: number;
  readonly turbidity: number;
  readonly departureKind: DepartureSceneKind;
  readonly departureLabel: string;
  readonly themeGradient: readonly [string, string];
  readonly accentHex: string;
  readonly summary: string;
  readonly bossName: string;
  readonly unlockCosmeticLiveryIndex: number | null;
}

export interface CareerLevelSpec {
  readonly id: string; // 'c-01' .. 'c-60'
  readonly levelNumber: number; // 1 .. 60
  readonly indexInStage: number; // 1 .. 10
  readonly stageId: StageId;
  readonly stageNumber: 1 | 2 | 3 | 4 | 5 | 6;
  readonly name: string;
  readonly activity: CareerActivityType;
  readonly objectiveText: string;
  readonly startLocationLabel: string;
  readonly spawnPos: Vec3Tuple;
  readonly routeSummary: string;
  readonly uniqueDelta: string;
  readonly difficulty: CareerDifficultyParams;
  readonly bonusGoalText: string;
  readonly completionCondition: string;
  readonly failureCondition: string;
  readonly hasCheckpoints: boolean;
  readonly firstTimeRewardCredits: number;
  readonly departureKind: DepartureSceneKind | null;
  readonly boss: CareerBossSpec | null;
}

export interface PilotRankSpec {
  readonly index: number;
  readonly name: string;
  readonly minStars: number;
  readonly badgeColor: string;
  readonly rewardNote: string;
}

export interface CareerSaveState {
  readonly schemaVersion: typeof CAREER_SCHEMA_VERSION;
  unlockedMaxLevel: number;
  levelStars: Record<string, 0 | 1 | 2 | 3>;
  levelBests: Record<string, number>;
  levelBestTimesSec: Record<string, number>;
  levelClears: Record<string, number>;
  rewardedLevelIds: string[];
  seenDepartureStages: StageId[];
  lastPlayedLevelId: string;
  careerCompleted: boolean;
}
