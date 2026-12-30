import {
  CAREER_SCHEMA_VERSION,
  CAREER_TOTAL_LEVELS,
  LEVELS_PER_STAGE,
  type CareerSaveState,
  type StageId,
} from '../../shared/CareerContracts';
import { createResilientStorage } from '../meta/storageRepo';
import type { SafeStorage } from '../platform/types';
import {
  CAREER_LEVELS,
  CAREER_STAGES,
  computePilotRank,
  getCareerLevel,
  getStageLevels,
} from './careerCatalog';

export const CAREER_STORAGE_KEY = 'apex_fighter_career_v1';

export interface CareerRepoOptions {
  /** Strictly for isolated test-only builds; never enabled in release or portal builds. */
  readonly unlockAllStages?: boolean | undefined;
  /** Optional isolated storage key (used only by the test-unlock build and unit tests). */
  readonly storageKey?: string | undefined;
}

const VALID_STAGE_IDS = new Set<string>(CAREER_STAGES.map((s) => s.id));
const VALID_LEVEL_IDS = new Set<string>(CAREER_LEVELS.map((l) => l.id));

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

export function createDefaultCareerState(): CareerSaveState {
  return {
    schemaVersion: CAREER_SCHEMA_VERSION,
    unlockedMaxLevel: 1,
    levelStars: {},
    levelBests: {},
    levelBestTimesSec: {},
    levelClears: {},
    rewardedLevelIds: [],
    seenDepartureStages: [],
    lastPlayedLevelId: 'c-01',
    careerCompleted: false,
  };
}

function sanitizeCareerState(raw: unknown): CareerSaveState {
  const def = createDefaultCareerState();
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Record<string, unknown>;

  const levelStars: Record<string, 0 | 1 | 2 | 3> = {};
  if (obj['levelStars'] && typeof obj['levelStars'] === 'object') {
    for (const [k, v] of Object.entries(obj['levelStars'] as Record<string, unknown>)) {
      if (VALID_LEVEL_IDS.has(k) && typeof v === 'number' && Number.isFinite(v)) {
        levelStars[k] = clampInt(v, 0, 3, 0) as 0 | 1 | 2 | 3;
      }
    }
  }
  const levelBests: Record<string, number> = {};
  if (obj['levelBests'] && typeof obj['levelBests'] === 'object') {
    for (const [k, v] of Object.entries(obj['levelBests'] as Record<string, unknown>)) {
      if (VALID_LEVEL_IDS.has(k) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        levelBests[k] = Math.floor(Math.min(99_999_999, v));
      }
    }
  }
  const levelBestTimesSec: Record<string, number> = {};
  if (obj['levelBestTimesSec'] && typeof obj['levelBestTimesSec'] === 'object') {
    for (const [k, v] of Object.entries(obj['levelBestTimesSec'] as Record<string, unknown>)) {
      if (VALID_LEVEL_IDS.has(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
        levelBestTimesSec[k] = Math.round(v * 10) / 10;
      }
    }
  }
  const levelClears: Record<string, number> = {};
  if (obj['levelClears'] && typeof obj['levelClears'] === 'object') {
    for (const [k, v] of Object.entries(obj['levelClears'] as Record<string, unknown>)) {
      if (VALID_LEVEL_IDS.has(k) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        levelClears[k] = clampInt(v, 0, 999_999, 0);
      }
    }
  }
  const rewarded = Array.isArray(obj['rewardedLevelIds'])
    ? Array.from(new Set(obj['rewardedLevelIds'].filter((x): x is string => typeof x === 'string' && VALID_LEVEL_IDS.has(x))))
    : [];
  const seenDeps = Array.isArray(obj['seenDepartureStages'])
    ? Array.from(new Set(obj['seenDepartureStages'].filter((x): x is StageId => typeof x === 'string' && VALID_STAGE_IDS.has(x))))
    : [];

  const lastPlayed = typeof obj['lastPlayedLevelId'] === 'string' && VALID_LEVEL_IDS.has(obj['lastPlayedLevelId'])
    ? obj['lastPlayedLevelId']
    : 'c-01';

  return {
    schemaVersion: CAREER_SCHEMA_VERSION,
    unlockedMaxLevel: clampInt(obj['unlockedMaxLevel'], 1, CAREER_TOTAL_LEVELS, 1),
    levelStars,
    levelBests,
    levelBestTimesSec,
    levelClears,
    rewardedLevelIds: rewarded,
    seenDepartureStages: seenDeps,
    lastPlayedLevelId: lastPlayed,
    careerCompleted: Boolean(obj['careerCompleted']),
  };
}

export interface CareerCompletionResult {
  readonly stars: 1 | 2 | 3;
  readonly score: number;
  readonly isNewBest: boolean;
  readonly rewardCredits: number;
  readonly duplicateRewardBlocked: boolean;
  readonly unlockedNextLevelId: string | null;
  readonly unlockedNextStageId: StageId | null;
  readonly stageCompleted: boolean;
  readonly careerCompletedNow: boolean;
  readonly newRankName: string | null;
}

export interface CareerStageStats {
  readonly stageId: StageId;
  readonly unlocked: boolean;
  readonly completedCount: number;
  readonly totalLevels: number;
  readonly completionPct: number;
  readonly starsEarned: number;
  readonly maxStars: number;
}

/**
 * Isolated Career Mode progression repository (`apex_fighter_career_v1`).
 * Never overwrites or interferes with Quick Play `MetaProfileRepository` (`apex_fighter_meta_v1`).
 */
export class CareerProgressRepository {
  private readonly storage: SafeStorage;
  private readonly storageKey: string;
  private readonly unlockAllStages: boolean;
  private state: CareerSaveState;

  constructor(primaryStorage?: SafeStorage | null, options?: CareerRepoOptions) {
    this.storage = createResilientStorage(primaryStorage);
    this.unlockAllStages = Boolean(options?.unlockAllStages);
    this.storageKey = options?.storageKey ?? CAREER_STORAGE_KEY;
    this.state = this.load();
  }

  public get snapshot(): CareerSaveState {
    return {
      ...this.state,
      levelStars: { ...this.state.levelStars },
      levelBests: { ...this.state.levelBests },
      levelBestTimesSec: { ...this.state.levelBestTimesSec },
      levelClears: { ...this.state.levelClears },
      rewardedLevelIds: [...this.state.rewardedLevelIds],
      seenDepartureStages: [...this.state.seenDepartureStages],
    };
  }

  private load(): CareerSaveState {
    const raw = this.storage.getItem(this.storageKey);
    const loaded = !raw ? createDefaultCareerState() : (() => {
      try {
        return sanitizeCareerState(JSON.parse(raw));
      } catch {
        return createDefaultCareerState();
      }
    })();
    if (this.unlockAllStages) {
      return { ...loaded, unlockedMaxLevel: CAREER_TOTAL_LEVELS };
    }
    return loaded;
  }

  private persist(): void {
    this.storage.setItem(this.storageKey, JSON.stringify(this.state));
  }

  public isLevelUnlocked(levelNumber: number): boolean {
    return levelNumber >= 1 && levelNumber <= this.state.unlockedMaxLevel;
  }

  public isStageUnlocked(stageId: StageId): boolean {
    const stage = CAREER_STAGES.find((s) => s.id === stageId);
    if (!stage) return false;
    return this.isLevelUnlocked(stage.levelStart);
  }

  public getTotalStars(): number {
    let total = 0;
    for (const v of Object.values(this.state.levelStars)) {
      total += v;
    }
    return total;
  }

  public getPilotRank() {
    return computePilotRank(this.getTotalStars(), this.state.careerCompleted);
  }

  public getStageStats(stageId: StageId): CareerStageStats {
    const levels = getStageLevels(stageId);
    let completedCount = 0;
    let starsEarned = 0;
    for (const l of levels) {
      if ((this.state.levelClears[l.id] ?? 0) > 0) completedCount += 1;
      starsEarned += this.state.levelStars[l.id] ?? 0;
    }
    return {
      stageId,
      unlocked: this.isStageUnlocked(stageId),
      completedCount,
      totalLevels: LEVELS_PER_STAGE,
      completionPct: Math.round((completedCount / LEVELS_PER_STAGE) * 100),
      starsEarned,
      maxStars: LEVELS_PER_STAGE * 3,
    };
  }

  public getContinueLevelId(): string {
    const highest = Math.min(CAREER_TOTAL_LEVELS, Math.max(1, this.state.unlockedMaxLevel));
    return `c-${String(highest).padStart(2, '0')}`;
  }

  public hasSeenDeparture(stageId: StageId): boolean {
    return this.state.seenDepartureStages.includes(stageId);
  }

  public markDepartureSeen(stageId: StageId): void {
    if (!this.state.seenDepartureStages.includes(stageId)) {
      this.state.seenDepartureStages.push(stageId);
      this.persist();
    }
  }

  public setLastPlayed(levelId: string): void {
    if (VALID_LEVEL_IDS.has(levelId)) {
      this.state.lastPlayedLevelId = levelId;
      this.persist();
    }
  }

  public recordLevelCompletion(params: {
    readonly levelId: string;
    readonly score: number;
    readonly elapsedSec: number;
    readonly stars: 1 | 2 | 3;
  }): CareerCompletionResult {
    const level = getCareerLevel(params.levelId);
    const prevRank = this.getPilotRank();
    const safeScore = Math.max(0, Math.floor(Number.isFinite(params.score) ? params.score : 0));
    const safeElapsed = Math.max(0.1, Math.round((Number.isFinite(params.elapsedSec) ? params.elapsedSec : 1) * 10) / 10);

    const prevBest = this.state.levelBests[level.id] ?? 0;
    const isNewBest = safeScore > prevBest;
    if (isNewBest) this.state.levelBests[level.id] = safeScore;

    const prevTime = this.state.levelBestTimesSec[level.id];
    if (prevTime === undefined || safeElapsed < prevTime) {
      this.state.levelBestTimesSec[level.id] = safeElapsed;
    }

    const prevStars = this.state.levelStars[level.id] ?? 0;
    if (params.stars > prevStars) this.state.levelStars[level.id] = params.stars;
    this.state.levelClears[level.id] = (this.state.levelClears[level.id] ?? 0) + 1;
    this.state.lastPlayedLevelId = level.id;

    // Duplicate reward guard: first-time credits granted strictly once per level ID.
    let rewardCredits = 0;
    let duplicateRewardBlocked = false;
    if (this.state.rewardedLevelIds.includes(level.id)) {
      duplicateRewardBlocked = true;
    } else {
      this.state.rewardedLevelIds.push(level.id);
      rewardCredits = level.firstTimeRewardCredits;
    }

    // Sequential unlock + stage unlock strictly on completing Level 10 of previous stage.
    let unlockedNextLevelId: string | null = null;
    let unlockedNextStageId: StageId | null = null;
    const stageCompleted = level.indexInStage === LEVELS_PER_STAGE;
    if (level.levelNumber < CAREER_TOTAL_LEVELS && this.state.unlockedMaxLevel < level.levelNumber + 1) {
      this.state.unlockedMaxLevel = level.levelNumber + 1;
      const nextLvl = CAREER_LEVELS[level.levelNumber]!;
      unlockedNextLevelId = nextLvl.id;
      if (stageCompleted) unlockedNextStageId = nextLvl.stageId;
    }

    const careerCompletedNow = level.levelNumber === CAREER_TOTAL_LEVELS && !this.state.careerCompleted;
    if (level.levelNumber === CAREER_TOTAL_LEVELS) {
      this.state.careerCompleted = true;
    }

    const nextRank = this.getPilotRank();
    this.persist();

    return {
      stars: params.stars,
      score: safeScore,
      isNewBest,
      rewardCredits,
      duplicateRewardBlocked,
      unlockedNextLevelId,
      unlockedNextStageId,
      stageCompleted,
      careerCompletedNow,
      newRankName: nextRank.index > prevRank.index ? nextRank.name : null,
    };
  }
}
