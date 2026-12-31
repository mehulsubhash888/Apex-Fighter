import { describe, expect, it } from 'vitest';
import { QUALITY_TIERS, QUALITY_TIER_BUDGETS } from '../shared/QualityTier';
import { CrazyGamesPlatformAdapter } from '../src/platform/crazygames';
import { PokiPlatformAdapter } from '../src/platform/poki';
import { StandalonePlatformAdapter } from '../src/platform/standalone';
import { createSafeStorage } from '../src/platform/types';
import { quatRotateVec3Into, type MutableVec3 } from '../src/math/quat';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { createInitialFighter, stepFighter6Dof } from '../src/sim/flight';

describe('Platform adapters, QualityTier contract, and rudder turning', () => {
  it('defines portal-fast, standard, and cinema QualityTier budgets', () => {
    expect(QUALITY_TIERS).toEqual(['portal-fast', 'standard', 'cinema']);
    expect(QUALITY_TIER_BUDGETS['portal-fast'].shaftSteps).toBe(0);
    expect(QUALITY_TIER_BUDGETS.cinema.shadowMapSize).toBe(2048);
  });

  it('guards storage safely when backing Storage throws SecurityError', () => {
    const throwingStorage = {
      length: 0,
      clear() { throw new Error('blocked'); },
      getItem() { throw new Error('blocked'); },
      key() { return null; },
      removeItem() { throw new Error('blocked'); },
      setItem() { throw new Error('blocked'); },
    } as Storage;

    const safe = createSafeStorage(throwingStorage);
    expect(safe.getItem('k')).toBeNull();
    expect(safe.setItem('k', 'v')).toBe(false);
    expect(safe.removeItem('k')).toBe(false);
  });

  it('keeps gameplayStart and gameplayStop strictly idempotent across all adapters', async () => {
    const standalone = new StandalonePlatformAdapter(null);
    const poki = new PokiPlatformAdapter(null);
    const cg = new CrazyGamesPlatformAdapter(null);

    for (const adapter of [standalone, poki, cg]) {
      await adapter.init();
      adapter.gameplayStart();
      adapter.gameplayStart(); // double fire ignored
      expect(adapter.isGameplayActive).toBe(true);
      adapter.gameplayStop();
      adapter.gameplayStop(); // double stop ignored
      expect(adapter.isGameplayActive).toBe(false);
      expect(await adapter.showInterstitialAd()).toBe(false);
      expect(await adapter.showRewardedAd()).toBe(false);
    }

    expect(standalone.startCount).toBe(1);
    expect(standalone.stopCount).toBe(1);
    expect(poki.startCalls).toBe(1);
    expect(poki.stopCalls).toBe(1);
    expect(cg.startCalls).toBe(1);
    expect(cg.stopCalls).toBe(1);
  });

  it('turns nose directly left (+yaw) and right (-yaw) via rudder input', () => {
    const leftJet = createInitialFighter('l', 'local');
    const rightJet = createInitialFighter('r', 'local');
    const fwd: MutableVec3 = { x: 0, y: 0, z: -1 };

    for (let i = 0; i < 20; i++) {
      stepFighter6Dof(leftJet, { seq: i + 1, pitch: 0, roll: -0.42, yaw: 1, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.8, () => 0);
      stepFighter6Dof(rightJet, { seq: i + 1, pitch: 0, roll: 0.42, yaw: -1, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.8, () => 0);
    }

    quatRotateVec3Into(leftJet.orientation, 0, 0, -1, fwd);
    expect(fwd.x).toBeLessThan(-0.2); // Turned LEFT (-X)

    quatRotateVec3Into(rightJet.orientation, 0, 0, -1, fwd);
    expect(fwd.x).toBeGreaterThan(0.2); // Turned RIGHT (+X)
  });

  it('caps bank angle strictly during sustained turning and auto-levels wings straight on release', () => {
    const jet = createInitialFighter('bank-cap', 'local');
    const right: MutableVec3 = { x: 1, y: 0, z: 0 };
    const up: MutableVec3 = { x: 0, y: 1, z: 0 };

    // Hold RIGHT turn (D / ArrowRight) for 5 full seconds (300 steps): never barrel rolls!
    for (let i = 0; i < 300; i++) {
      stepFighter6Dof(jet, { seq: i + 1, pitch: 0, roll: 1, yaw: -1, throttle: 0.85, afterburner: false }, FIXED_DT_SEC, 0.7, () => 0, undefined, { autoLevelRoll: true });
      quatRotateVec3Into(jet.orientation, 1, 0, 0, right);
      quatRotateVec3Into(jet.orientation, 0, 1, 0, up);
      const bankRad = Math.abs(Math.atan2(-right.y, Math.max(0.05, up.y)));
      expect(up.y).toBeGreaterThan(0.65); // Never flips upside down!
      expect(bankRad).toBeLessThan(0.76); // Stays strictly capped (~38-42 deg)!
    }

    // Release steering for 1.2 seconds (72 steps): smoothly snaps straight back to level wings!
    for (let i = 0; i < 72; i++) {
      stepFighter6Dof(jet, { seq: 301 + i, pitch: 0, roll: 0, yaw: 0, throttle: 0.85, afterburner: false }, FIXED_DT_SEC, 0.7, () => 0, undefined, { autoLevelRoll: true });
    }
    quatRotateVec3Into(jet.orientation, 1, 0, 0, right);
    quatRotateVec3Into(jet.orientation, 0, 1, 0, up);
    const settledBankDeg = Math.abs((Math.atan2(-right.y, Math.max(0.05, up.y)) * 180) / Math.PI);
    expect(settledBankDeg).toBeLessThan(3.0);
  });
});
