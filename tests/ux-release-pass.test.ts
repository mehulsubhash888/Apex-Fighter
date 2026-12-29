import { describe, expect, it } from 'vitest';
import type { SortieBreakdown } from '../shared/MetaContracts';
import { evaluateNewlyCompletedChallenges } from '../src/meta/challenges';
import {
  clampSensitivity,
  clampVolume,
  loadGameSettings,
  saveGameSetting,
  SETTINGS_KEYS,
} from '../src/meta/settings';
import { MetaProfileRepository } from '../src/meta/storageRepo';
import { TUTORIAL_STEPS, TutorialController } from '../src/meta/tutorial';
import { createSafeStorage } from '../src/platform/types';
import { drawTutorialCallouts } from '../src/render/tutorialCallouts';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { SimulationWorld } from '../src/sim/world';

function createMemStorage() {
  const map = new Map<string, string>();
  return createSafeStorage({
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(k: string) { return map.get(k) ?? null; },
    key(i: number) { return [...map.keys()][i] ?? null; },
    removeItem(k: string) { map.delete(k); },
    setItem(k: string, v: string) { map.set(k, v); },
  });
}

describe('Settings persistence, defaults, and clamping', () => {
  it('defaults auto-acceleration OFF, respects reduced-motion, and preserves saved preferences', () => {
    const store = createMemStorage();
    const fresh = loadGameSettings(store, 'desktop', 'cinema', true);
    expect(fresh.autoAccel).toBe(false);
    expect(fresh.volume).toBeCloseTo(0.85, 5);
    expect(fresh.muted).toBe(false);
    expect(fresh.quality).toBe('cinema');
    expect(fresh.controlScheme).toBe('arcade');
    expect(fresh.sensitivity).toBeCloseTo(1.0, 5);
    expect(fresh.inputMode).toBe('keyboard');
    expect(fresh.reducedMotion).toBe(true);

    // Save custom values and confirm legacy keys match existing storage layout.
    saveGameSetting(store, 'autoAccel', true);
    saveGameSetting(store, 'volume', 0.4);
    saveGameSetting(store, 'muted', true);
    saveGameSetting(store, 'quality', 'portal-fast');
    saveGameSetting(store, 'controlScheme', 'sim-inverted');
    saveGameSetting(store, 'sensitivity', 1.35);
    saveGameSetting(store, 'inputMode', 'touch');
    saveGameSetting(store, 'reducedMotion', false);

    expect(store.getItem(SETTINGS_KEYS.autoAccel)).toBe('on');
    expect(store.getItem(SETTINGS_KEYS.ctrl)).toBe('sim-inverted');
    expect(store.getItem(SETTINGS_KEYS.inputMode)).toBe('touch');

    const loaded = loadGameSettings(store, 'desktop', 'cinema', true);
    expect(loaded.autoAccel).toBe(true);
    expect(loaded.volume).toBeCloseTo(0.4, 5);
    expect(loaded.muted).toBe(true);
    expect(loaded.quality).toBe('portal-fast');
    expect(loaded.controlScheme).toBe('sim-inverted');
    expect(loaded.sensitivity).toBeCloseTo(1.35, 5);
    expect(loaded.inputMode).toBe('touch');
    expect(loaded.reducedMotion).toBe(false);

    // Bounds clamping for malformed values.
    expect(clampVolume(-5)).toBe(0);
    expect(clampVolume(9)).toBe(1);
    expect(clampVolume('NaN')).toBeCloseTo(0.85, 5);
    expect(clampSensitivity(0.1)).toBe(0.6);
    expect(clampSensitivity(5.0)).toBe(1.5);
  });
});

describe('Mission progression, M4 Canyon Showdown, and optional skill challenges', () => {
  it('unlocks M1 -> M2 (or via tutorial) -> M3 -> M4 and tracks best stars and clears', () => {
    const repo = new MetaProfileRepository(createMemStorage());
    expect(repo.isMissionUnlocked('m1-ocean-strike')).toBe(true);
    expect(repo.isMissionUnlocked('m2-valley-intercept')).toBe(false);
    expect(repo.isMissionUnlocked('m3-iron-armada')).toBe(false);
    expect(repo.isMissionUnlocked('m4-canyon-showdown')).toBe(false);

    // Completing M1 unlocks M2 and records best stars.
    const s1 = repo.settleSortiePayout({ sortieId: 'p-1', missionId: 'm1-ocean-strike', totalScore: 3000, completed: true, stars: 2 });
    expect(s1.unlockedMissionId).toBe('m2-valley-intercept');
    expect(repo.isMissionUnlocked('m2-valley-intercept')).toBe(true);
    expect(repo.snapshot.missionStars['m1-ocean-strike']).toBe(2);
    expect(repo.snapshot.missionClears['m1-ocean-strike']).toBe(1);

    // Lower star replay must not overwrite a higher best star rating.
    repo.settleSortiePayout({ sortieId: 'p-2', missionId: 'm1-ocean-strike', totalScore: 1500, completed: true, stars: 1 });
    expect(repo.snapshot.missionStars['m1-ocean-strike']).toBe(2);
    expect(repo.snapshot.missionClears['m1-ocean-strike']).toBe(2);

    // Clearing M2 unlocks M3; clearing M3 unlocks M4.
    expect(repo.settleSortiePayout({ sortieId: 'p-3', missionId: 'm2-valley-intercept', totalScore: 2800, completed: true, stars: 2 }).unlockedMissionId).toBe('m3-iron-armada');
    expect(repo.settleSortiePayout({ sortieId: 'p-4', missionId: 'm3-iron-armada', totalScore: 4500, completed: true, stars: 3 }).unlockedMissionId).toBe('m4-canyon-showdown');
    expect(repo.isMissionUnlocked('m4-canyon-showdown')).toBe(true);

    // Completing tutorial on a fresh profile also unlocks M2 directly.
    const newcomer = new MetaProfileRepository(createMemStorage());
    newcomer.updateTutorial(true, false, 4);
    const tutReward = newcomer.claimTutorialReward();
    expect(tutReward.unlockedM2).toBe(true);
    expect(newcomer.isMissionUnlocked('m2-valley-intercept')).toBe(true);
  });

  it('runs M4 Canyon Showdown without gates, with ace leader HP, no enemy respawn, and clean retry', () => {
    const world = new SimulationWorld({
      id: 'm4-test',
      seed: 99,
      sortie: 'sunset-canyon',
      missionId: 'm4-canyon-showdown',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 17.28,
      humidity: 0.7,
      turbidity: 2.8,
      terrainHeightAt: () => 50,
      spawnAiCount: 4,
    });
    expect(world.gates.length).toBe(0);
    expect(world.aiAgents.length).toBe(4);
    expect(world.aiAgents[0]!.entity.health).toBe(145);
    expect(world.getMissionObjective()).toEqual({ label: 'HOSTILES', done: 0, total: 4 });

    // Eliminate one drone and advance past normal 5s respawn window: it must stay eliminated.
    world.aiAgents[0]!.entity.alive = false;
    world.aiAgents[0]!.respawnTimerSec = 0.01;
    world.stepFixed({ seq: 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.8, afterburner: false }, FIXED_DT_SEC);
    expect(world.aiAgents[0]!.entity.alive).toBe(false);
    expect(world.getMissionObjective().done).toBe(1);

    // Retry restores all 4 patrol fighters cleanly.
    world.resetPlayer();
    expect(world.aiAgents.every((a) => a.entity.alive)).toBe(true);
    expect(world.aiAgents[0]!.entity.health).toBe(145);
  });

  it('evaluates and rewards optional skill challenges strictly once each', () => {
    const breakdown: SortieBreakdown = {
      sortieId: 'ch-1', missionId: 'm1-ocean-strike', completed: true,
      kills: 2, surfaceStrikes: 2, gatesCleared: 0, shotsFired: 10, shotsHit: 5,
      accuracyRatio: 0.5, elapsedSec: 72, remainingHealthPct: 80,
      killScore: 500, strikeScore: 1000, gateScore: 0, comboBonus: 500,
      accuracyBonus: 200, timeBonus: 378, damageBonus: 480, totalScore: 3058,
      rank: 'A', stars: 2, isNewPersonalBest: true, validatedPayout: 1000,
    };
    const newly = evaluateNewlyCompletedChallenges(breakdown, ['clean-skies']);
    expect(newly.map((c) => c.id)).toEqual(['sharp-shooter', 'ace-hunter', 'rapid-strike']);

    const repo = new MetaProfileRepository(createMemStorage());
    const r1 = repo.settleChallenges(breakdown);
    expect(r1.completedTitles.length).toBe(4);
    expect(r1.bonusCredits).toBe(200 + 225 + 250 + 300);
    const r2 = repo.settleChallenges(breakdown);
    expect(r2.bonusCredits).toBe(0);
    expect(r2.completedTitles.length).toBe(0);
  });
});

describe('Paused dimmed step-by-step tutorial flow', () => {
  it('advances one instruction at a time via advance(), completes cleanly, skips, resets, and renders dimmer scrim', () => {
    const tut = new TutorialController();
    for (let i = 0; i < TUTORIAL_STEPS.length - 1; i++) {
      expect(tut.isLastStep).toBe(false);
      expect(tut.advance()).toBe(true);
    }
    expect(tut.isLastStep).toBe(true);
    expect(tut.advance()).toBe(true);
    expect(tut.completed).toBe(true);
    expect(tut.isActive).toBe(false);
    expect(tut.advance()).toBe(false);

    tut.reset();
    expect(tut.isActive).toBe(true);
    expect(tut.currentStepIndex).toBe(0);
    tut.skip();
    expect(tut.isActive).toBe(false);

    // Smoke-test dimmed spotlight scrim path (evenodd cutout) on mock canvas context.
    const fills: string[] = [];
    const ctx = {
      font: '11px monospace',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'round',
      lineJoin: 'round',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      save() {},
      restore() {},
      beginPath() {},
      rect() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      closePath() {},
      arc() {},
      fill(rule?: string) { fills.push(rule ?? 'nonzero'); },
      stroke() {},
      measureText(s: string) { return { width: s.length * 6.8 }; },
      strokeText() {},
      fillText() {},
    } as unknown as CanvasRenderingContext2D;

    drawTutorialCallouts(
      ctx,
      {
        stepId: 'throttle',
        controls: { 'btn-boost': { left: 600, top: 380, right: 680, bottom: 424 } },
        inputMode: 'keyboard',
        dimmed: true,
      },
      {
        width: 800, height: 450, dprScale: 0.75, cx: 400, cy: 216, pipY: 237,
        fpmX: 400, fpmY: 216, speedPillX: 185, speedPillY: 208, altPillX: 615, altPillY: 208,
        radarLeft: 680, radarCy: 68, arcR: 261, targetHint: null,
      },
    );
    expect(fills).toContain('evenodd');
  });
});
