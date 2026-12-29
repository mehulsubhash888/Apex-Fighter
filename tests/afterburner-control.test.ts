import { describe, expect, it } from 'vitest';
import { FIXED_DT_SEC } from '../src/sim/constants';
import {
  createInitialFighter,
  resetAfterburnerControl,
  resolveInitialAutoAccel,
  stepAfterburnerControl,
  stepFighter6Dof,
  toggleAfterburnerKey,
  type AfterburnerControlState,
} from '../src/sim/flight';

describe('F-key afterburner toggle and auto-accel interaction', () => {
  it('toggles afterburner off/on reliably and ignores key repeat events', () => {
    const ctrl: AfterburnerControlState = { throttle: 0.82, afterburner: true, afterburnerOverride: null };
    toggleAfterburnerKey(ctrl, false);
    expect(ctrl.afterburner).toBe(false);
    expect(ctrl.afterburnerOverride).toBe(false);

    // Holding F emits repeat events that must NOT flip the toggle back.
    toggleAfterburnerKey(ctrl, true);
    toggleAfterburnerKey(ctrl, true);
    expect(ctrl.afterburner).toBe(false);

    toggleAfterburnerKey(ctrl, false);
    expect(ctrl.afterburner).toBe(true);
    expect(ctrl.afterburnerOverride).toBe(true);
  });

  it('keeps F-key selection intact while auto-acceleration ramps throttle', () => {
    const ctrl: AfterburnerControlState = { throttle: 0.78, afterburner: true, afterburnerOverride: null };
    toggleAfterburnerKey(ctrl, false);
    for (let i = 0; i < 120; i++) {
      stepAfterburnerControl(ctrl, { boostHeld: false, brakeHeld: false, autoAccel: true, dtSec: FIXED_DT_SEC });
    }
    expect(ctrl.throttle).toBeCloseTo(0.92, 3);
    expect(ctrl.afterburner).toBe(false);
    expect(ctrl.afterburnerOverride).toBe(false);
  });

  it('preserves Shift boost, Ctrl brake threshold, and clean sortie reset', () => {
    const ctrl: AfterburnerControlState = { throttle: 0.82, afterburner: true, afterburnerOverride: null };
    toggleAfterburnerKey(ctrl, false);
    // Boost engages afterburner & clears manual off override.
    stepAfterburnerControl(ctrl, { boostHeld: true, brakeHeld: false, autoAccel: true, dtSec: 0.1 });
    expect(ctrl.afterburner).toBe(true);
    expect(ctrl.afterburnerOverride).toBeNull();
    expect(ctrl.throttle).toBeGreaterThan(0.82);

    // Brake below 0.62 drops afterburner off and clears forced-ON override.
    toggleAfterburnerKey(ctrl, false); // off
    toggleAfterburnerKey(ctrl, false); // on override
    for (let i = 0; i < 60; i++) {
      stepAfterburnerControl(ctrl, { boostHeld: false, brakeHeld: true, autoAccel: true, dtSec: 0.05 });
    }
    expect(ctrl.throttle).toBeCloseTo(0.22, 3);
    expect(ctrl.afterburner).toBe(false);
    expect(ctrl.afterburnerOverride).toBeNull();

    // Sortie reset restores default armed afterburner state.
    toggleAfterburnerKey(ctrl, false);
    resetAfterburnerControl(ctrl, 0.82);
    expect(ctrl.throttle).toBeCloseTo(0.82, 5);
    expect(ctrl.afterburner).toBe(true);
    expect(ctrl.afterburnerOverride).toBeNull();
  });

  it('propagates F-key toggle directly to flight simulation and exhaust VFX intensity', () => {
    const jetOn = createInitialFighter('ab-on', 'local');
    const jetOff = createInitialFighter('ab-off', 'local');
    const ctrlOn: AfterburnerControlState = { throttle: 0.90, afterburner: true, afterburnerOverride: null };
    const ctrlOff: AfterburnerControlState = { throttle: 0.90, afterburner: true, afterburnerOverride: null };
    toggleAfterburnerKey(ctrlOff, false);

    for (let i = 0; i < 30; i++) {
      stepAfterburnerControl(ctrlOn, { boostHeld: false, brakeHeld: false, autoAccel: true, dtSec: FIXED_DT_SEC });
      stepAfterburnerControl(ctrlOff, { boostHeld: false, brakeHeld: false, autoAccel: true, dtSec: FIXED_DT_SEC });
      stepFighter6Dof(jetOn, { seq: i + 1, pitch: 0, roll: 0, yaw: 0, throttle: ctrlOn.throttle, afterburner: ctrlOn.afterburner }, FIXED_DT_SEC, 0.6, () => 0);
      stepFighter6Dof(jetOff, { seq: i + 1, pitch: 0, roll: 0, yaw: 0, throttle: ctrlOff.throttle, afterburner: ctrlOff.afterburner }, FIXED_DT_SEC, 0.6, () => 0);
    }

    expect(jetOn.vfx.afterburner).toBe(true);
    expect(jetOff.vfx.afterburner).toBe(false);
    expect(jetOn.vfx.shockDiamondIntensity).toBeGreaterThan(jetOff.vfx.shockDiamondIntensity + 0.35);
    expect(Math.hypot(jetOn.velocity.x, jetOn.velocity.y, jetOn.velocity.z)).toBeGreaterThan(
      Math.hypot(jetOff.velocity.x, jetOff.velocity.y, jetOff.velocity.z),
    );
  });

  it('defaults auto-acceleration off for new players and preserves saved preferences', () => {
    // New player with no saved preference (or unexpected stored string) starts OFF.
    expect(resolveInitialAutoAccel(null)).toBe(false);
    expect(resolveInitialAutoAccel(undefined)).toBe(false);
    expect(resolveInitialAutoAccel('invalid')).toBe(false);

    // Returning player's explicit saved choice is preserved.
    expect(resolveInitialAutoAccel('on')).toBe(true);
    expect(resolveInitialAutoAccel('off')).toBe(false);

    // With auto-accel OFF and no boost/brake held, throttle stays where the pilot left it.
    const ctrl: AfterburnerControlState = { throttle: 0.72, afterburner: false, afterburnerOverride: null };
    for (let i = 0; i < 60; i++) {
      stepAfterburnerControl(ctrl, { boostHeld: false, brakeHeld: false, autoAccel: false, dtSec: FIXED_DT_SEC });
    }
    expect(ctrl.throttle).toBeCloseTo(0.72, 5);
    expect(ctrl.afterburner).toBe(false);
  });
});
