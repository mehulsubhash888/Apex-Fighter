export const META_SCHEMA_VERSION = 1 as const;

export type UpgradeTrack = 'engine' | 'turn' | 'armor' | 'countermeasures';

export interface UpgradeLevels {
  engine: number;
  turn: number;
  armor: number;
  countermeasures: number;
}

export type ScoreEventKind = 'kill' | 'surface-strike' | 'gate' | 'assist';

export interface ScoreEvent {
  readonly kind: ScoreEventKind;
  readonly targetKind: string;
  readonly combo: number;
  readonly basePoints: number;
  readonly simTimeSec: number;
}

export type SortieRank = 'S' | 'A' | 'B' | 'C' | 'D';

export interface SortieBreakdown {
  readonly sortieId: string;
  readonly missionId: string;
  readonly completed: boolean;
  readonly kills: number;
  readonly surfaceStrikes: number;
  readonly gatesCleared: number;
  readonly shotsFired: number;
  readonly shotsHit: number;
  readonly accuracyRatio: number;
  readonly elapsedSec: number;
  readonly remainingHealthPct: number;
  readonly killScore: number;
  readonly strikeScore: number;
  readonly gateScore: number;
  readonly comboBonus: number;
  readonly accuracyBonus: number;
  readonly timeBonus: number;
  readonly damageBonus: number;
  readonly totalScore: number;
  readonly rank: SortieRank;
  readonly stars: 0 | 1 | 2 | 3;
  readonly isNewPersonalBest: boolean;
  readonly validatedPayout: number;
}

export interface DailyRewardState {
  /** UTC epoch day index (Math.floor(ms / 86_400_000)), or null if never claimed. */
  lastClaimDayUtc: number | null;
  /** Current consecutive streak count (0 = none, 1..7 active cycle). */
  streakCount: number;
  /** Last UTC timestamp seen (guards against backwards clock skew). */
  lastSeenTimestampMs: number;
  /** Total daily rewards claimed lifetime. */
  totalClaims: number;
}

export type DailyClaimRejectReason = 'already-claimed' | 'clock-skew';

export interface DailyRewardStatus {
  readonly canClaim: boolean;
  readonly nextDayIndex: number; // 1..7
  readonly rewardCredits: number;
  readonly streakCount: number;
  readonly reason: DailyClaimRejectReason | null;
}

export type TutorialStepId = 'throttle' | 'steer' | 'cannon' | 'missile-flare' | 'pause';

export interface TutorialState {
  completed: boolean;
  skipped: boolean;
  currentStepIndex: number;
  rewardClaimed: boolean;
}

export interface MetaProfileState {
  readonly schemaVersion: typeof META_SCHEMA_VERSION;
  credits: number;
  selectedAircraftIndex: number;
  selectedLiveryIndex: number;
  unlockedAircraftIds: string[];
  unlockedLiveryIndices: number[];
  unlockedMissionIds: string[];
  missionStars: Record<string, 0 | 1 | 2 | 3>;
  missionClears: Record<string, number>;
  completedChallengeIds: string[];
  upgrades: UpgradeLevels;
  personalBests: Record<string, number>;
  settledSortieIds: string[];
  adBonusSortieIds: string[];
  daily: DailyRewardState;
  tutorial: TutorialState;
}
