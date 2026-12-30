import {
  META_SCHEMA_VERSION,
  type MetaProfileState,
  type UpgradeTrack,
} from '../../shared/MetaContracts';
import type { SafeStorage } from '../platform/types';
import { AIRCRAFT_CLASSES, LIVERY_PRESETS, MISSION_PRESETS } from '../sim/worldEvents';
import { evaluateNewlyCompletedChallenges, SKILL_CHALLENGES } from './challenges';
import {
  claimDailyReward as applyDailyClaim,
  getDailyRewardStatus,
} from './dailyRewards';
import { TUTORIAL_REWARD_CREDITS } from './tutorial';
import {
  getAircraftUnlockCost,
  getLiveryUnlockCost,
  getUpgradeCost,
  MAX_UPGRADE_LEVEL,
} from './hangarController';
import {
  computeRewardedAdBonus,
  computeValidatedPayout,
  sanitizeCredits,
} from './scoreAndEconomy';

export const META_STORAGE_KEY = 'apex_fighter_meta_v1';
export const MAX_WALLET_CREDITS = 999_999;
export const STARTER_CREDITS = 600;
const MAX_HISTORY_IDS = 48;

/**
 * Wraps SafeStorage with a guaranteed in-memory Map fallback so incognito/sandboxed
 * portal iframes that throw on localStorage writes never lose session state or throw.
 */
export function createResilientStorage(primary?: SafeStorage | null): SafeStorage {
  const memory = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      try {
        const val = primary?.getItem(key);
        if (val !== null && val !== undefined) {
          memory.set(key, val);
          return val;
        }
      } catch {
        // Fall through to in-memory copy.
      }
      return memory.get(key) ?? null;
    },
    setItem(key: string, value: string): boolean {
      memory.set(key, value);
      try {
        return primary?.setItem(key, value) ?? true;
      } catch {
        return true;
      }
    },
    removeItem(key: string): boolean {
      memory.delete(key);
      try {
        return primary?.removeItem(key) ?? true;
      } catch {
        return true;
      }
    },
  };
}

export function createDefaultMetaProfile(): MetaProfileState {
  return {
    schemaVersion: META_SCHEMA_VERSION,
    credits: STARTER_CREDITS,
    selectedAircraftIndex: 0,
    selectedLiveryIndex: 0,
    unlockedAircraftIds: [AIRCRAFT_CLASSES[0]?.id ?? 'af-22'],
    unlockedLiveryIndices: [0],
    unlockedMissionIds: [MISSION_PRESETS[0]?.id ?? 'm1-ocean-strike'],
    missionStars: {},
    missionClears: {},
    completedChallengeIds: [],
    upgrades: {
      engine: 0,
      turn: 0,
      armor: 0,
      countermeasures: 0,
    },
    personalBests: {},
    settledSortieIds: [],
    adBonusSortieIds: [],
    daily: {
      lastClaimDayUtc: null,
      streakCount: 0,
      lastSeenTimestampMs: 0,
      totalClaims: 0,
    },
    tutorial: {
      completed: false,
      skipped: false,
      currentStepIndex: 0,
      rewardClaimed: false,
    },
  };
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

function sanitizeProfile(raw: unknown): MetaProfileState {
  const def = createDefaultMetaProfile();
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Record<string, unknown>;
  const u = (obj['upgrades'] && typeof obj['upgrades'] === 'object')
    ? (obj['upgrades'] as Record<string, unknown>)
    : {};
  const d = (obj['daily'] && typeof obj['daily'] === 'object')
    ? (obj['daily'] as Record<string, unknown>)
    : {};
  const t = (obj['tutorial'] && typeof obj['tutorial'] === 'object')
    ? (obj['tutorial'] as Record<string, unknown>)
    : {};

  const validAirIds = new Set(AIRCRAFT_CLASSES.map((c) => c.id));
  const unlockedAir = Array.isArray(obj['unlockedAircraftIds'])
    ? obj['unlockedAircraftIds'].filter((x): x is string => typeof x === 'string' && validAirIds.has(x))
    : [];
  const starterId = AIRCRAFT_CLASSES[0]?.id ?? 'af-22';
  if (!unlockedAir.includes(starterId)) unlockedAir.unshift(starterId);

  const unlockedLiv = Array.isArray(obj['unlockedLiveryIndices'])
    ? Array.from(
        new Set(
          obj['unlockedLiveryIndices']
            .filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
            .map((x) => Math.max(0, Math.min(LIVERY_PRESETS.length - 1, Math.floor(x)))),
        ),
      )
    : [];
  if (!unlockedLiv.includes(0)) unlockedLiv.unshift(0);

  const personalBests: Record<string, number> = {};
  if (obj['personalBests'] && typeof obj['personalBests'] === 'object') {
    for (const [k, v] of Object.entries(obj['personalBests'] as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        personalBests[k] = Math.floor(Math.min(99_999_999, v));
      }
    }
  }

  const settled = Array.isArray(obj['settledSortieIds'])
    ? obj['settledSortieIds'].filter((x): x is string => typeof x === 'string').slice(-MAX_HISTORY_IDS)
    : [];
  const adBonus = Array.isArray(obj['adBonusSortieIds'])
    ? obj['adBonusSortieIds'].filter((x): x is string => typeof x === 'string').slice(-MAX_HISTORY_IDS)
    : [];

  const lastClaimRaw = d['lastClaimDayUtc'];
  const lastClaimDayUtc =
    typeof lastClaimRaw === 'number' && Number.isFinite(lastClaimRaw) && lastClaimRaw >= 0
      ? Math.floor(lastClaimRaw)
      : null;

  const validMissionIds = new Set<string>(MISSION_PRESETS.map((m) => m.id));
  const unlockedMissions = Array.isArray(obj['unlockedMissionIds'])
    ? Array.from(new Set(obj['unlockedMissionIds'].filter((x): x is string => typeof x === 'string' && validMissionIds.has(x))))
    : [];
  const firstMissionId = MISSION_PRESETS[0]?.id ?? 'm1-ocean-strike';
  if (!unlockedMissions.includes(firstMissionId)) unlockedMissions.unshift(firstMissionId);

  const missionStars: Record<string, 0 | 1 | 2 | 3> = {};
  if (obj['missionStars'] && typeof obj['missionStars'] === 'object') {
    for (const [k, v] of Object.entries(obj['missionStars'] as Record<string, unknown>)) {
      if (validMissionIds.has(k) && typeof v === 'number' && Number.isFinite(v)) {
        missionStars[k] = clampInt(v, 0, 3, 0) as 0 | 1 | 2 | 3;
      }
    }
  }
  const missionClears: Record<string, number> = {};
  if (obj['missionClears'] && typeof obj['missionClears'] === 'object') {
    for (const [k, v] of Object.entries(obj['missionClears'] as Record<string, unknown>)) {
      if (validMissionIds.has(k) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        missionClears[k] = clampInt(v, 0, 999_999, 0);
      }
    }
  }
  const validChallengeIds = new Set(SKILL_CHALLENGES.map((c) => c.id));
  const completedChallenges = Array.isArray(obj['completedChallengeIds'])
    ? Array.from(new Set(obj['completedChallengeIds'].filter((x): x is string => typeof x === 'string' && validChallengeIds.has(x))))
    : [];

  return {
    schemaVersion: META_SCHEMA_VERSION,
    credits: sanitizeCredits(obj['credits'], MAX_WALLET_CREDITS),
    selectedAircraftIndex: clampInt(obj['selectedAircraftIndex'], 0, AIRCRAFT_CLASSES.length - 1, 0),
    selectedLiveryIndex: clampInt(obj['selectedLiveryIndex'], 0, LIVERY_PRESETS.length - 1, 0),
    unlockedAircraftIds: unlockedAir,
    unlockedLiveryIndices: unlockedLiv,
    unlockedMissionIds: unlockedMissions,
    missionStars,
    missionClears,
    completedChallengeIds: completedChallenges,
    upgrades: {
      engine: clampInt(u['engine'], 0, MAX_UPGRADE_LEVEL, 0),
      turn: clampInt(u['turn'], 0, MAX_UPGRADE_LEVEL, 0),
      armor: clampInt(u['armor'], 0, MAX_UPGRADE_LEVEL, 0),
      countermeasures: clampInt(u['countermeasures'], 0, MAX_UPGRADE_LEVEL, 0),
    },
    personalBests,
    settledSortieIds: settled,
    adBonusSortieIds: adBonus,
    daily: {
      lastClaimDayUtc,
      streakCount: clampInt(d['streakCount'], 0, 7, 0),
      lastSeenTimestampMs:
        typeof d['lastSeenTimestampMs'] === 'number' && Number.isFinite(d['lastSeenTimestampMs']) && d['lastSeenTimestampMs'] >= 0
          ? Math.floor(d['lastSeenTimestampMs'])
          : 0,
      totalClaims: clampInt(d['totalClaims'], 0, 1_000_000, 0),
    },
    tutorial: {
      completed: Boolean(t['completed']),
      skipped: Boolean(t['skipped']),
      currentStepIndex: clampInt(t['currentStepIndex'], 0, 4, 0),
      rewardClaimed: Boolean(t['rewardClaimed']),
    },
  };
}

/**
 * Single authority-friendly persistence service for Apex-Fighter meta progression.
 * Intentionally exposes NO raw addCredits/setCredits injection API; every wallet delta
 * originates from validated sortie payouts, daily streaks, rewarded ads, or purchases.
 */
export class MetaProfileRepository {
  private readonly storage: SafeStorage;
  private state: MetaProfileState;

  constructor(primaryStorage?: SafeStorage | null) {
    this.storage = createResilientStorage(primaryStorage);
    this.state = this.load();
  }

  public get snapshot(): MetaProfileState {
    return {
      ...this.state,
      unlockedAircraftIds: [...this.state.unlockedAircraftIds],
      unlockedLiveryIndices: [...this.state.unlockedLiveryIndices],
      unlockedMissionIds: [...this.state.unlockedMissionIds],
      missionStars: { ...this.state.missionStars },
      missionClears: { ...this.state.missionClears },
      completedChallengeIds: [...this.state.completedChallengeIds],
      upgrades: { ...this.state.upgrades },
      personalBests: { ...this.state.personalBests },
      settledSortieIds: [...this.state.settledSortieIds],
      adBonusSortieIds: [...this.state.adBonusSortieIds],
      daily: { ...this.state.daily },
      tutorial: { ...this.state.tutorial },
    };
  }

  private load(): MetaProfileState {
    const raw = this.storage.getItem(META_STORAGE_KEY);
    if (!raw) return createDefaultMetaProfile();
    try {
      return sanitizeProfile(JSON.parse(raw));
    } catch {
      return createDefaultMetaProfile();
    }
  }

  private persist(): void {
    this.storage.setItem(META_STORAGE_KEY, JSON.stringify(this.state));
  }

  private addCreditsInternal(amount: number): number {
    const delta = sanitizeCredits(amount, MAX_WALLET_CREDITS);
    this.state.credits = sanitizeCredits(this.state.credits + delta, MAX_WALLET_CREDITS);
    return delta;
  }

  /** Settles a validated sortie payout once per sortieId, updates personal best, stars, and mission unlocks. */
  public settleSortiePayout(params: {
    readonly sortieId: string;
    readonly missionId: string;
    readonly totalScore: number;
    readonly completed: boolean;
    readonly stars: 0 | 1 | 2 | 3;
  }): {
    readonly credited: number;
    readonly isNewBest: boolean;
    readonly duplicate: boolean;
    readonly unlockedMissionId: string | null;
  } {
    if (!params.sortieId || this.state.settledSortieIds.includes(params.sortieId)) {
      return { credited: 0, isNewBest: false, duplicate: true, unlockedMissionId: null };
    }
    const safeScore = sanitizeCredits(params.totalScore, 99_999_999);
    const prevBest = this.state.personalBests[params.missionId] ?? 0;
    const isNewBest = safeScore > prevBest;
    if (isNewBest) this.state.personalBests[params.missionId] = safeScore;

    let unlockedMissionId: string | null = null;
    if (params.completed) {
      const prevStars = this.state.missionStars[params.missionId] ?? 0;
      if (params.stars > prevStars) this.state.missionStars[params.missionId] = params.stars;
      this.state.missionClears[params.missionId] = (this.state.missionClears[params.missionId] ?? 0) + 1;
      const spec = MISSION_PRESETS.find((m) => m.id === params.missionId);
      if (spec?.unlocksMissionId && !this.state.unlockedMissionIds.includes(spec.unlocksMissionId)) {
        this.state.unlockedMissionIds.push(spec.unlocksMissionId);
        unlockedMissionId = spec.unlocksMissionId;
      }
    }

    const payout = computeValidatedPayout({
      totalScore: safeScore,
      completed: params.completed,
      stars: params.stars,
      isNewPersonalBest: isNewBest,
    });
    const credited = this.addCreditsInternal(payout);
    this.state.settledSortieIds.push(params.sortieId);
    if (this.state.settledSortieIds.length > MAX_HISTORY_IDS) {
      this.state.settledSortieIds.shift();
    }
    this.persist();
    return { credited, isNewBest, duplicate: false, unlockedMissionId };
  }

  public isMissionUnlocked(missionId: string): boolean {
    return this.state.unlockedMissionIds.includes(missionId);
  }

  /** Grants a capped, deduplicated first-time Career level credit reward into the shared Hangar wallet. */
  public grantCareerReward(levelId: string, amount: number): number {
    const key = `career:${levelId}`;
    if (!levelId || this.state.settledSortieIds.includes(key)) return 0;
    const safeAmt = sanitizeCredits(amount, 2500);
    if (safeAmt <= 0) return 0;
    const credited = this.addCreditsInternal(safeAmt);
    this.state.settledSortieIds.push(key);
    if (this.state.settledSortieIds.length > MAX_HISTORY_IDS) {
      this.state.settledSortieIds.shift();
    }
    this.persist();
    return credited;
  }

  public unlockMission(missionId: string): boolean {
    if (!MISSION_PRESETS.some((m) => m.id === missionId)) return false;
    if (this.state.unlockedMissionIds.includes(missionId)) return false;
    this.state.unlockedMissionIds.push(missionId);
    this.persist();
    return true;
  }

  /** Evaluates and rewards newly completed optional skill challenges strictly once each. */
  public settleChallenges(breakdown: Parameters<typeof evaluateNewlyCompletedChallenges>[0]): {
    readonly completedTitles: string[];
    readonly bonusCredits: number;
  } {
    const newly = evaluateNewlyCompletedChallenges(breakdown, this.state.completedChallengeIds);
    if (newly.length === 0) return { completedTitles: [], bonusCredits: 0 };
    let totalBonus = 0;
    const titles: string[] = [];
    for (const ch of newly) {
      this.state.completedChallengeIds.push(ch.id);
      totalBonus += this.addCreditsInternal(ch.rewardCredits);
      titles.push(ch.title);
    }
    this.persist();
    return { completedTitles: titles, bonusCredits: totalBonus };
  }

  /** Applies a capped ×2 rewarded-ad bonus strictly once per sortieId after ad verification callback. */
  public async claimSortieAdBonus(
    sortieId: string,
    basePayout: number,
    showRewardedAd: () => Promise<boolean>,
  ): Promise<{ readonly granted: boolean; readonly bonusCredits: number }> {
    if (!sortieId || this.state.adBonusSortieIds.includes(sortieId)) {
      return { granted: false, bonusCredits: 0 };
    }
    if (!this.state.settledSortieIds.includes(sortieId)) {
      return { granted: false, bonusCredits: 0 };
    }
    let adOk = false;
    try {
      adOk = Boolean(await showRewardedAd());
    } catch {
      adOk = false;
    }
    if (!adOk) return { granted: false, bonusCredits: 0 };
    const bonus = computeRewardedAdBonus(basePayout);
    const credited = this.addCreditsInternal(bonus);
    this.state.adBonusSortieIds.push(sortieId);
    if (this.state.adBonusSortieIds.length > MAX_HISTORY_IDS) {
      this.state.adBonusSortieIds.shift();
    }
    this.persist();
    return { granted: true, bonusCredits: credited };
  }

  public getDailyStatus(nowMs: number = Date.now()) {
    return getDailyRewardStatus(this.state.daily, nowMs);
  }

  public claimDailyReward(nowMs: number = Date.now()): {
    readonly ok: boolean;
    readonly rewardCredits: number;
    readonly streakCount: number;
    readonly reason: 'already-claimed' | 'clock-skew' | null;
  } {
    const res = applyDailyClaim(this.state.daily, nowMs);
    if (!res.ok) {
      return { ok: false, rewardCredits: 0, streakCount: this.state.daily.streakCount, reason: res.reason };
    }
    this.state.daily = res.nextState;
    const credited = this.addCreditsInternal(res.rewardCredits);
    this.persist();
    return { ok: true, rewardCredits: credited, streakCount: res.nextState.streakCount, reason: null };
  }

  public unlockOrSelectAircraft(index: number): { readonly ok: boolean; readonly reason?: string } {
    const cls = AIRCRAFT_CLASSES[index];
    if (!cls) return { ok: false, reason: 'invalid-aircraft' };
    if (this.state.unlockedAircraftIds.includes(cls.id)) {
      this.state.selectedAircraftIndex = index;
      this.persist();
      return { ok: true };
    }
    const cost = getAircraftUnlockCost(index);
    if (this.state.credits < cost) return { ok: false, reason: 'insufficient-credits' };
    this.state.credits = sanitizeCredits(this.state.credits - cost, MAX_WALLET_CREDITS);
    this.state.unlockedAircraftIds.push(cls.id);
    this.state.selectedAircraftIndex = index;
    this.persist();
    return { ok: true };
  }

  public unlockOrSelectLivery(index: number): { readonly ok: boolean; readonly reason?: string } {
    if (index < 0 || index >= LIVERY_PRESETS.length) return { ok: false, reason: 'invalid-livery' };
    if (this.state.unlockedLiveryIndices.includes(index)) {
      this.state.selectedLiveryIndex = index;
      this.persist();
      return { ok: true };
    }
    const cost = getLiveryUnlockCost(index);
    if (this.state.credits < cost) return { ok: false, reason: 'insufficient-credits' };
    this.state.credits = sanitizeCredits(this.state.credits - cost, MAX_WALLET_CREDITS);
    this.state.unlockedLiveryIndices.push(index);
    this.state.selectedLiveryIndex = index;
    this.persist();
    return { ok: true };
  }

  public purchaseUpgrade(track: UpgradeTrack): { readonly ok: boolean; readonly level: number; readonly reason?: string } {
    const curLvl = this.state.upgrades[track];
    if (curLvl >= MAX_UPGRADE_LEVEL) {
      return { ok: false, level: curLvl, reason: 'max-level' };
    }
    const cost = getUpgradeCost(curLvl);
    if (this.state.credits < cost) {
      return { ok: false, level: curLvl, reason: 'insufficient-credits' };
    }
    this.state.credits = sanitizeCredits(this.state.credits - cost, MAX_WALLET_CREDITS);
    this.state.upgrades[track] = curLvl + 1;
    this.persist();
    return { ok: true, level: this.state.upgrades[track] };
  }

  public updateTutorial(completed: boolean, skipped: boolean, currentStepIndex: number): void {
    this.state.tutorial = {
      completed: Boolean(completed),
      skipped: Boolean(skipped),
      currentStepIndex: clampInt(currentStepIndex, 0, 4, 0),
      rewardClaimed: this.state.tutorial.rewardClaimed,
    };
    this.persist();
  }

  /** Grants the one-time newcomer training bonus strictly once and unlocks M2 Valley Intercept. */
  public claimTutorialReward(): { readonly granted: boolean; readonly credits: number; readonly unlockedM2: boolean } {
    if (!this.state.tutorial.completed || this.state.tutorial.rewardClaimed) {
      return { granted: false, credits: 0, unlockedM2: false };
    }
    this.state.tutorial.rewardClaimed = true;
    const unlockedM2 = !this.state.unlockedMissionIds.includes('m2-valley-intercept');
    if (unlockedM2) this.state.unlockedMissionIds.push('m2-valley-intercept');
    const credited = this.addCreditsInternal(TUTORIAL_REWARD_CREDITS);
    this.persist();
    return { granted: true, credits: credited, unlockedM2 };
  }

  public resetTutorial(): void {
    this.state.tutorial = {
      completed: false,
      skipped: false,
      currentStepIndex: 0,
      rewardClaimed: this.state.tutorial.rewardClaimed,
    };
    this.persist();
  }
}
