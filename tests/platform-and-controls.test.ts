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
});
