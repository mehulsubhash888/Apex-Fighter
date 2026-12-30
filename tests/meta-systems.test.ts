import { describe, expect, it } from 'vitest';
import {
  claimDailyReward,
  DAILY_REWARD_SCHEDULE,
  getDailyRewardStatus,
  MS_PER_UTC_DAY,
} from '../src/meta/dailyRewards';
import {
  canAffordAircraft,
  canAffordUpgrade,
  getAircraftUnlockCost,
  getUpgradeCost,
  getUpgradeDeltaPreview,
  MAX_UPGRADE_LEVEL,
} from '../src/meta/hangarController';
import {
  computeValidatedPayout,
  MAX_AD_BONUS_PER_SORTIE,
  MAX_PAYOUT_PER_SORTIE,
  sanitizeCredits,
  SortieScoreTracker,
} from '../src/meta/scoreAndEconomy';
import {
  createResilientStorage,
  MetaProfileRepository,
  STARTER_CREDITS,
} from '../src/meta/storageRepo';
import { TutorialController } from '../src/meta/tutorial';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { SimulationWorld } from '../src/sim/world';

describe('Apex-Fighter meta systems (Hangar, Score, Economy, Daily, Tutorial)', () => {
  it('computes deterministic sortie score breakdowns, rank/stars, and emits structured sim events', () => {
    const tracker = new SortieScoreTracker('sortie-1', 'm1-ocean-strike');
    tracker.recordEvent({ kind: 'kill', targetKind: 'drone', combo: 1, basePoints: 250, simTimeSec: 12 });
    tracker.recordEvent({ kind: 'surface-strike', targetKind: 'carrier', combo: 3, basePoints: 1200, simTimeSec: 34 });
    tracker.recordEvent({ kind: 'gate', targetKind: 'sky-gate', combo: 2, basePoints: 150, simTimeSec: 40 });
    tracker.recordShotStats(20, 15);

    const b = tracker.finalize({
      completed: true,
      elapsedSec: 90,
      remainingHealthPct: 82,
      previousBestScore: 1000,
    });
    expect(b.kills).toBe(1);
    expect(b.surfaceStrikes).toBe(1);
    expect(b.gatesCleared).toBe(1);
    expect(b.accuracyRatio).toBeCloseTo(0.75, 5);
    expect(b.accuracyBonus).toBe(300);
    expect(b.timeBonus).toBe(Math.round((180 - 90) * 3.5));
    expect(b.damageBonus).toBe(Math.round(82 * 6));
    expect(b.comboBonus).toBe(1200 * 2 + 150 * 1);
    expect(b.rank).toBe('S');
    expect(b.stars).toBe(3);
    expect(b.isNewPersonalBest).toBe(true);
    expect(b.validatedPayout).toBeGreaterThan(500);

    // Confirm SimulationWorld drains structured ScoreEvents cleanly without HUD mutation.
    const world = new SimulationWorld({
      id: 'score-ev-test',
      seed: 11,
      sortie: 'sunset-canyon',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 17.0,
      humidity: 0.7,
      turbidity: 2.8,
      terrainHeightAt: () => 50,
      spawnAiCount: 1,
    });
    const gp = world.gates[0]!.position;
    world.player.position = { x: gp[0], y: gp[1], z: gp[2] };
    world.stepFixed({ seq: 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.8, afterburner: false }, FIXED_DT_SEC);
    const evs = world.drainScoreEvents();
    expect(evs.some((e) => e.kind === 'gate')).toBe(true);
    expect(world.drainScoreEvents().length).toBe(0);
  });

  it('clamps economy values, deduplicates sortie payouts, and exposes no raw currency injection API', () => {
    expect(sanitizeCredits(-500)).toBe(0);
    expect(sanitizeCredits(NaN)).toBe(0);
    expect(sanitizeCredits(Infinity)).toBe(0);
    expect(sanitizeCredits(999_999, MAX_PAYOUT_PER_SORTIE)).toBe(MAX_PAYOUT_PER_SORTIE);

    expect(computeValidatedPayout({ totalScore: -999, completed: false, stars: 0, isNewPersonalBest: false })).toBe(40);
    expect(computeValidatedPayout({ totalScore: 1e9, completed: true, stars: 3, isNewPersonalBest: true })).toBe(MAX_PAYOUT_PER_SORTIE);

    const repo = new MetaProfileRepository(null);
    // Security invariant: no client-trustable raw wallet injection methods.
    expect('addCredits' in repo).toBe(false);
    expect('setCredits' in repo).toBe(false);

    const first = repo.settleSortiePayout({ sortieId: 's-1', missionId: 'm1', totalScore: 3000, completed: true, stars: 2 });
    const dup = repo.settleSortiePayout({ sortieId: 's-1', missionId: 'm1', totalScore: 999999, completed: true, stars: 3 });
    expect(first.credited).toBeGreaterThan(0);
    expect(first.duplicate).toBe(false);
    expect(dup.credited).toBe(0);
    expect(dup.duplicate).toBe(true);
    expect(repo.snapshot.personalBests['m1']).toBe(3000);
  });

  it('handles rewarded ad bonuses strictly once per settled sortie and checks upgrade affordability/deltas', async () => {
    const repo = new MetaProfileRepository(null);
    const settled = repo.settleSortiePayout({ sortieId: 's-ad', missionId: 'm1', totalScore: 2500, completed: true, stars: 2 });
    const before = repo.snapshot.credits;

    const denied = await repo.claimSortieAdBonus('s-ad', settled.credited, async () => false);
    expect(denied.granted).toBe(false);
    expect(repo.snapshot.credits).toBe(before);

    const ok = await repo.claimSortieAdBonus('s-ad', 999999, async () => true);
    expect(ok.granted).toBe(true);
    expect(ok.bonusCredits).toBe(MAX_AD_BONUS_PER_SORTIE);

    const replay = await repo.claimSortieAdBonus('s-ad', 500, async () => true);
    expect(replay.granted).toBe(false);

    // Affordability & Hangar upgrade delta bar preview.
    expect(canAffordUpgrade(100, 0)).toBe(false);
    expect(canAffordUpgrade(getUpgradeCost(0), 0)).toBe(true);
    expect(canAffordUpgrade(99999, MAX_UPGRADE_LEVEL)).toBe(false);
    expect(canAffordAircraft(STARTER_CREDITS, 1)).toBe(false);
    expect(canAffordAircraft(getAircraftUnlockCost(1), 1)).toBe(true);

    const delta = getUpgradeDeltaPreview(0, { engine: 0, turn: 0, armor: 0, countermeasures: 0 }, 'turn');
    expect(delta.after.turn).toBeGreaterThan(delta.before.turn);
    expect(delta.delta).toBe(delta.after.turn - delta.before.turn);

    const freshRepo = new MetaProfileRepository(null);
    const failJet = freshRepo.unlockOrSelectAircraft(2);
    expect(failJet.ok).toBe(false);
    const buyEngine = freshRepo.purchaseUpgrade('engine');
    expect(buyEngine.ok).toBe(true);
    expect(buyEngine.level).toBe(1);
    const buyTurn = freshRepo.purchaseUpgrade('turn');
    expect(buyTurn.ok).toBe(true);
    expect(buyTurn.level).toBe(1);
  });

  it('enforces UTC daily-reward streak progression, double-claim blocking, clock-skew guard, and reset', () => {
    const day0 = 20_000 * MS_PER_UTC_DAY + 3600_000;
    const baseState = { lastClaimDayUtc: null, streakCount: 0, lastSeenTimestampMs: 0, totalClaims: 0 };

    // Day 1 claim
    const c1 = claimDailyReward(baseState, day0);
    expect(c1.ok).toBe(true);
    expect(c1.rewardCredits).toBe(DAILY_REWARD_SCHEDULE[0]);
    expect(c1.nextState.streakCount).toBe(1);

    // Same UTC day double-claim blocked
    const dup = claimDailyReward(c1.nextState, day0 + 5_000_000);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.reason).toBe('already-claimed');

    // Backwards clock skew blocked
    const skew = getDailyRewardStatus(c1.nextState, day0 - MS_PER_UTC_DAY);
    expect(skew.canClaim).toBe(false);
    expect(skew.reason).toBe('clock-skew');

    // Consecutive UTC day increments streak to Day 2
    const c2 = claimDailyReward(c1.nextState, day0 + MS_PER_UTC_DAY);
    expect(c2.ok).toBe(true);
    expect(c2.nextState.streakCount).toBe(2);
    expect(c2.rewardCredits).toBe(DAILY_REWARD_SCHEDULE[1]);

    // Missed day resets streak cleanly back to Day 1
    const reset = claimDailyReward(c2.nextState, day0 + 3 * MS_PER_UTC_DAY);
    expect(reset.ok).toBe(true);
    expect(reset.nextState.streakCount).toBe(1);
    expect(reset.rewardCredits).toBe(DAILY_REWARD_SCHEDULE[0]);

    // Incognito / throwing storage falls back cleanly to in-memory Map without throwing.
    const throwingStorage = {
      getItem() { throw new Error('blocked'); },
      setItem() { throw new Error('quota'); },
      removeItem() { throw new Error('blocked'); },
    };
    const resilient = createResilientStorage(throwingStorage);
    expect(resilient.setItem('k', 'v')).toBe(true);
    expect(resilient.getItem('k')).toBe('v');
    const repo = new MetaProfileRepository(throwingStorage);
    const claimed = repo.claimDailyReward(day0);
    expect(claimed.ok).toBe(true);
    expect(repo.claimDailyReward(day0).ok).toBe(false);
  });

  it('advances, skips, resets, and rewards the one-time newcomer tutorial strictly once', () => {
    const tut = new TutorialController();
    expect(tut.currentStep?.id).toBe('throttle');
    expect(tut.currentStep?.spotlightIds).toContain('btn-boost');
    expect(tut.observe({ throttleUsed: false, steerUsed: true, cannonUsed: false, ordnanceOrFlareUsed: false, pauseOrRestartUsed: false })).toBe(false);
    expect(tut.observe({ throttleUsed: true, steerUsed: false, cannonUsed: false, ordnanceOrFlareUsed: false, pauseOrRestartUsed: false })).toBe(true);
    expect(tut.currentStep?.id).toBe('steer');
    // First-time onboarding is compulsory until completed once.
    expect(tut.canSkip).toBe(false);
    expect(tut.skip()).toBe(false);
    expect(tut.isActive).toBe(true);
    // Optional replay after reset allows skipping.
    tut.reset();
    expect(tut.canSkip).toBe(true);
    expect(tut.skip()).toBe(true);
    expect(tut.isActive).toBe(false);
    expect(tut.currentStep).toBeNull();
    tut.reset();
    expect(tut.isActive).toBe(true);
    expect(tut.currentStep?.id).toBe('throttle');

    // Complete all 5 steps and verify one-time +250 CR training bonus integrity.
    const repo = new MetaProfileRepository(null);
    expect(repo.claimTutorialReward().granted).toBe(false);
    repo.updateTutorial(true, false, 4);
    const startBal = repo.snapshot.credits;
    const bonus = repo.claimTutorialReward();
    expect(bonus.granted).toBe(true);
    expect(bonus.credits).toBe(250);
    expect(repo.snapshot.credits).toBe(startBal + 250);
    // Resetting tutorial later must NOT re-grant the +250 CR reward!
    repo.resetTutorial();
    repo.updateTutorial(true, false, 4);
    expect(repo.claimTutorialReward().granted).toBe(false);
  });
});
