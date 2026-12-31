import { describe, expect, it } from 'vitest';
import { VirtualFlightStick } from '../src/input/touchControls';
import { quatRotateVec3Into, type MutableVec3 } from '../src/math/quat';
import { loadGameSettings, saveGameSetting, SETTINGS_KEYS } from '../src/meta/settings';
import { createSafeStorage } from '../src/platform/types';
import { buildCockpitTelemetry } from '../src/render/cockpitOverlay';
import { getCameraModeLabel, nextGameplayCameraMode } from '../src/render/renderTypes';
import { SharedCameraRig } from '../src/render/sceneData';
import { ParticlePool } from '../src/render/particlePool';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { createInitialFighter, stepFighter6Dof } from '../src/sim/flight';
import { SimulationWorld } from '../src/sim/world';

describe('Cockpit view, camera cycling, manual 360° attitude, and live warnings', () => {
  it('cycles Chase -> Cockpit -> Front -> Lock -> Chase cleanly and preserves labels', () => {
    expect(nextGameplayCameraMode('chase')).toBe('cockpit');
    expect(nextGameplayCameraMode('cockpit')).toBe('front');
    expect(nextGameplayCameraMode('front')).toBe('target');
    expect(nextGameplayCameraMode('target')).toBe('chase');
    expect(getCameraModeLabel('chase')).toBe('CHASE');
    expect(getCameraModeLabel('cockpit')).toBe('COCKPIT');
    expect(getCameraModeLabel('front')).toBe('FRONT');
    expect(getCameraModeLabel('target')).toBe('LOCK');
  });

  it('defaults flightAssist to manual, persists auto-level toggle, and ignores unwanted auto-leveling', () => {
    const mem = new Map<string, string>();
    const storage = createSafeStorage({
      get length() { return mem.size; },
      clear: () => { mem.clear(); },
      key: (i) => Array.from(mem.keys())[i] ?? null,
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => { mem.set(k, v); },
      removeItem: (k) => { mem.delete(k); },
    });
    expect(loadGameSettings(storage, 'desktop', 'cinema', false).flightAssist).toBe('manual');
    saveGameSetting(storage, 'flightAssist', 'auto-level');
    expect(mem.get(SETTINGS_KEYS.flightAssist)).toBe('auto-level');
    expect(loadGameSettings(storage, 'desktop', 'cinema', false).flightAssist).toBe('auto-level');

    // Manual pitch climb retention: pitch up, then release — jet must hold climb angle instead of leveling.
    const pitchJet = createInitialFighter('manual-pitch', 'local');
    const fwd: MutableVec3 = { x: 0, y: 0, z: -1 };
    for (let i = 0; i < 24; i++) {
      stepFighter6Dof(pitchJet, { seq: i + 1, pitch: 0.7, roll: 0, yaw: 0, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.5, () => 0);
    }
    quatRotateVec3Into(pitchJet.orientation, 0, 0, -1, fwd);
    const pitchAtReleaseDeg = (Math.asin(Math.max(-1, Math.min(1, fwd.y))) * 180) / Math.PI;
    expect(pitchAtReleaseDeg).toBeGreaterThan(18);

    // Release input (simulate releasing keyboard or floating touch stick): pitch retained!
    const stick = new VirtualFlightStick(0.12);
    stick.begin(1, 100, 300, 100, 300, 50);
    stick.move(1, 100, 260);
    expect(stick.y).toBeLessThan(-0.5);
    stick.end(1);
    expect(stick.x).toBe(0);
    expect(stick.y).toBe(0);

    // Wait 0.45s for angular damping to settle pitch momentum, then snapshot retained climb attitude!
    for (let i = 0; i < 27; i++) {
      stepFighter6Dof(pitchJet, { seq: 30 + i, pitch: stick.y, roll: stick.x, yaw: 0, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.5, () => 0);
    }
    quatRotateVec3Into(pitchJet.orientation, 0, 0, -1, fwd);
    const pitchSettledDeg = (Math.asin(Math.max(-1, Math.min(1, fwd.y))) * 180) / Math.PI;
    expect(pitchSettledDeg).toBeGreaterThan(20);

    // Hold zero input for another full second: jet MUST retain its climb attitude without leveling toward 0°!
    for (let i = 0; i < 60; i++) {
      stepFighter6Dof(pitchJet, { seq: 60 + i, pitch: 0, roll: 0, yaw: 0, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.5, () => 0);
    }
    quatRotateVec3Into(pitchJet.orientation, 0, 0, -1, fwd);
    const pitchAfterReleaseDeg = (Math.asin(Math.max(-1, Math.min(1, fwd.y))) * 180) / Math.PI;
    expect(Math.abs(pitchAfterReleaseDeg - pitchSettledDeg)).toBeLessThan(2.0);

    // Manual bank retention: roll right past 45°, release — wings MUST stay banked, never auto-level!
    const bankJet = createInitialFighter('manual-bank', 'local');
    const right: MutableVec3 = { x: 1, y: 0, z: 0 };
    const up: MutableVec3 = { x: 0, y: 1, z: 0 };
    for (let i = 0; i < 28; i++) {
      stepFighter6Dof(bankJet, { seq: i + 1, pitch: 0, roll: 0.85, yaw: 0, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.5, () => 0);
    }
    quatRotateVec3Into(bankJet.orientation, 1, 0, 0, right);
    quatRotateVec3Into(bankJet.orientation, 0, 1, 0, up);
    const bankAtReleaseDeg = (Math.atan2(-right.y, up.y) * 180) / Math.PI;
    expect(Math.abs(bankAtReleaseDeg)).toBeGreaterThan(42);

    for (let i = 0; i < 75; i++) {
      stepFighter6Dof(bankJet, { seq: 40 + i, pitch: 0, roll: 0, yaw: 0, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.5, () => 0);
    }
    quatRotateVec3Into(bankJet.orientation, 1, 0, 0, right);
    quatRotateVec3Into(bankJet.orientation, 0, 1, 0, up);
    const bankAfterReleaseDeg = (Math.atan2(-right.y, up.y) * 180) / Math.PI;
    expect(Math.abs(bankAfterReleaseDeg)).toBeGreaterThan(36);
  });

  it('completes unrestricted 360° vertical loops, full rolls, and inverted flight with unit quaternions', () => {
    // Full vertical loop (pitch crosses +90°, reaches inverted up.y < -0.8, returns upright!)
    const loopJet = createInitialFighter('loop-360', 'local');
    loopJet.position.y = 1400;
    loopJet.velocity = { x: 0, y: 0, z: -320 };
    let sawInverted = false;
    let returnedUpright = false;
    const up: MutableVec3 = { x: 0, y: 1, z: 0 };
    for (let i = 0; i < 360; i++) {
      stepFighter6Dof(loopJet, { seq: i + 1, pitch: 1, roll: 0, yaw: 0, throttle: 1, afterburner: true }, FIXED_DT_SEC, 0.4, () => 0);
      const q = loopJet.orientation;
      expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 3);
      quatRotateVec3Into(q, 0, 1, 0, up);
      if (up.y < -0.8) sawInverted = true;
      if (sawInverted && up.y > 0.85) { returnedUpright = true; break; }
    }
    expect(sawInverted).toBe(true);
    expect(returnedUpright).toBe(true);

    // Full 360° aileron roll
    const rollJet = createInitialFighter('roll-360', 'local');
    rollJet.position.y = 1200;
    let rollInverted = false;
    let rollRecovered = false;
    for (let i = 0; i < 240; i++) {
      stepFighter6Dof(rollJet, { seq: i + 1, pitch: 0, roll: 1, yaw: 0, throttle: 0.9, afterburner: true }, FIXED_DT_SEC, 0.4, () => 0);
      const q = rollJet.orientation;
      expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 3);
      quatRotateVec3Into(q, 0, 1, 0, up);
      if (up.y < -0.85) rollInverted = true;
      if (rollInverted && up.y > 0.85) { rollRecovered = true; break; }
    }
    expect(rollInverted).toBe(true);
    expect(rollRecovered).toBe(true);
  });

  it('turns heading and flight path cleanly on left/right input without requiring Q/E in manual mode', () => {
    const runTurn = (sideDir: number) => {
      const jet = createInitialFighter(`turn-${sideDir}`, 'local');
      jet.position.y = 500;
      const fwd: MutableVec3 = { x: 0, y: 0, z: -1 };
      const right: MutableVec3 = { x: 1, y: 0, z: 0 };
      const up: MutableVec3 = { x: 0, y: 1, z: 0 };
      const samples: Array<{ t: number; hdg: number; roll: number; x: number; y: number; vx: number }> = [];
      for (let i = 0; i < 120; i++) {
        // Matches exact arcade mapping restored in src/main.ts (yawCmd = sideDir, rollCmd = -sideDir, no Q/E!)
        stepFighter6Dof(
          jet,
          { seq: i + 1, pitch: 0, roll: -sideDir, yaw: sideDir, throttle: 0.85, afterburner: true },
          FIXED_DT_SEC,
          0.4,
          () => 0,
        );
        if (i === 17 || i === 35 || i === 59 || i === 89 || i === 119) {
          quatRotateVec3Into(jet.orientation, 0, 0, -1, fwd);
          quatRotateVec3Into(jet.orientation, 1, 0, 0, right);
          quatRotateVec3Into(jet.orientation, 0, 1, 0, up);
          samples.push({
            t: Math.round(((i + 1) / 60) * 100) / 100,
            hdg: Math.round((((Math.atan2(fwd.x, -fwd.z) * 180) / Math.PI) + 360) % 360 * 10) / 10,
            roll: Math.round(((Math.atan2(-right.y, up.y) * 180) / Math.PI) * 10) / 10,
            x: Math.round(jet.position.x),
            y: Math.round(jet.position.y),
            vx: Math.round(jet.velocity.x),
          });
        }
      }
      return { jet, samples };
    };

    const leftTurn = runTurn(1);
    const rightTurn = runTurn(-1);
    // Left turn turns heading monotonically CCW (360° -> 250°), moves X strictly negative, VX negative, while rolling full 360°.
    expect(leftTurn.samples[0]!.vx).toBeLessThan(-20);
    expect(leftTurn.samples[1]!.x).toBeLessThan(-20);
    expect(leftTurn.samples[2]!.x).toBeLessThan(leftTurn.samples[1]!.x - 40);
    expect(leftTurn.samples[4]!.x).toBeLessThan(-250);
    expect(leftTurn.samples[4]!.hdg).toBeLessThan(leftTurn.samples[3]!.hdg);
    expect(leftTurn.samples[3]!.hdg).toBeLessThan(leftTurn.samples[2]!.hdg);
    expect(leftTurn.samples[2]!.hdg).toBeLessThan(leftTurn.samples[1]!.hdg);
    expect(leftTurn.samples[1]!.hdg).toBeLessThan(leftTurn.samples[0]!.hdg);
    // Right turn is the exact symmetric CW mirror (0° -> 109°), moves X strictly positive, VX positive, while rolling full 360°.
    expect(rightTurn.samples[0]!.vx).toBeGreaterThan(20);
    expect(rightTurn.samples[1]!.x).toBeGreaterThan(20);
    expect(rightTurn.samples[2]!.x).toBeGreaterThan(rightTurn.samples[1]!.x + 40);
    expect(rightTurn.samples[4]!.x).toBeGreaterThan(250);
    expect(rightTurn.samples[4]!.hdg).toBeGreaterThan(rightTurn.samples[3]!.hdg);
    expect(rightTurn.samples[3]!.hdg).toBeGreaterThan(rightTurn.samples[2]!.hdg);
    expect(rightTurn.samples[2]!.hdg).toBeGreaterThan(rightTurn.samples[1]!.hdg);
    expect(rightTurn.samples[1]!.hdg).toBeGreaterThan(rightTurn.samples[0]!.hdg);

    // Alternating left -> right -> left -> right reversals must NOT accumulate nose-down pitch kicks or dive!
    const altJet = createInitialFighter('turn-alt', 'local');
    altJet.position.y = 300;
    const altFwd: MutableVec3 = { x: 0, y: 0, z: -1 };
    for (let i = 0; i < 160; i++) {
      const side = (Math.floor(i / 40) % 2 === 0) ? 1 : -1;
      stepFighter6Dof(
        altJet,
        { seq: i + 1, pitch: 0, roll: -side, yaw: side, throttle: 0.85, afterburner: true },
        FIXED_DT_SEC,
        0.4,
        () => 0,
      );
    }
    quatRotateVec3Into(altJet.orientation, 0, 0, -1, altFwd);
    const altPitchDeg = (Math.asin(Math.max(-1, Math.min(1, altFwd.y))) * 180) / Math.PI;
    expect(Math.abs(altPitchDeg)).toBeLessThan(2.0);
    expect(altJet.position.y).toBeGreaterThan(260);
  });

  it('synchronizes live cockpit telemetry & warnings and clears warnings on reset/recovery', () => {
    const world = new SimulationWorld({
      id: 'cockpit-sync',
      seed: 101,
      sortie: 'ocean-strike',
      missionId: 'm1-ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 14,
      humidity: 0.5,
      turbidity: 2.0,
      terrainHeightAt: () => 50,
    });
    expect(world.flightAssist).toBe('manual');

    // Trigger stall, low fuel, critical damage, over-G, overspeed, incoming missile.
    world.player.health = 18;
    world.player.fuel = 12;
    world.player.stallActive = true;
    world.player.overGActive = true;
    world.player.gLoad = 9.5;
    world.player.overspeedActive = true;
    world.incomingWarning = true;
    // Run one fixed step to populate activeWarnings from live state.
    world.stepFixed({ seq: 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.9, afterburner: true }, FIXED_DT_SEC);
    const snap = world.createSnapshot();
    const tel = buildCockpitTelemetry(snap, {
      aglMeters: world.player.aglMeters,
      gLoad: world.player.gLoad,
      fuel: world.player.fuel,
      stallActive: world.player.stallActive,
      incomingMissile: world.incomingWarning,
      lockedTargetId: 'carrier-1',
      activeWarnings: world.activeWarnings,
      ammoMissiles: world.ammoMissiles,
      ammoAgm: world.ammoAgm,
      ammoCannon: world.ammoCannon,
      ammoFlares: world.ammoFlares,
    });
    expect(tel.fuelPct).toBe(12);
    expect(tel.healthPct).toBe(18);
    expect(tel.locked).toBe(true);
    expect(tel.warningCodes).toContain('CRITICAL_HP');
    expect(tel.warningCodes).toContain('BINGO_FUEL');

    // Cockpit & Front cameras match exact player orientation quaternion with zero flip.
    const rig = new SharedCameraRig();
    const particles = new ParticlePool();
    const cockpitCam = rig.update(snap.entities[0]!, snap, 'cockpit', {
      gates: [], groundTargets: [], tracers: [], particles, cameraMode: 'cockpit',
      screenShake: 0, liveryIndex: 0, lockedTargetPos: null, stallActive: false, crashPos: null, crashTimerSec: 0,
    });
    const frontCam = rig.update(snap.entities[0]!, snap, 'front', {
      gates: [], groundTargets: [], tracers: [], particles, cameraMode: 'front',
      screenShake: 0, liveryIndex: 0, lockedTargetPos: null, stallActive: false, crashPos: null, crashTimerSec: 0,
    });
    expect(cockpitCam.renderQuat).toEqual(snap.entities[0]!.orientationQuat);
    expect(frontCam.renderQuat).toEqual(snap.entities[0]!.orientationQuat);

    // Resetting player clears stale warnings immediately.
    world.resetPlayer();
    expect(world.activeWarnings).toHaveLength(0);
    expect(world.incomingWarning).toBe(false);
    expect(world.player.health).toBe(100);
    expect(world.player.fuel).toBe(100);
  });
});
