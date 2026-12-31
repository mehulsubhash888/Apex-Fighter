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

function headingDeg(q: { x: number; y: number; z: number; w: number }): number {
  const fwd: MutableVec3 = { x: 0, y: 0, z: -1 };
  quatRotateVec3Into(q, 0, 0, -1, fwd);
  return ((Math.atan2(fwd.x, -fwd.z) * 180) / Math.PI + 360) % 360;
}

function bankDeg(q: { x: number; y: number; z: number; w: number }): number {
  const right: MutableVec3 = { x: 1, y: 0, z: 0 };
  const up: MutableVec3 = { x: 0, y: 1, z: 0 };
  quatRotateVec3Into(q, 1, 0, 0, right);
  quatRotateVec3Into(q, 0, 1, 0, up);
  return (Math.atan2(-right.y, up.y) * 180) / Math.PI;
}

function signedHeadingDelta(from: number, to: number): number {
  let d = (to - from) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

describe('Arcade default controls, wing leveling, stall removal, cockpit, and optional manual 360°', () => {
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

  it('defaults flightAssist to auto-level, migrates old v1 manual saves, and persists v2 manual choice', () => {
    const mem = new Map<string, string>();
    const storage = createSafeStorage({
      get length() { return mem.size; },
      clear: () => { mem.clear(); },
      key: (i) => Array.from(mem.keys())[i] ?? null,
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => { mem.set(k, v); },
      removeItem: (k) => { mem.delete(k); },
    });
    // Simulate legacy v1 save from the temporary manual-default builds:
    mem.set('apex_flight_assist_v1', 'manual');
    expect(SETTINGS_KEYS.flightAssist).toBe('apex_flight_assist_v2');
    expect(loadGameSettings(storage, 'desktop', 'cinema', false).flightAssist).toBe('auto-level');

    // Explicitly toggling to optional manual under v2 persists properly.
    saveGameSetting(storage, 'flightAssist', 'manual');
    expect(mem.get(SETTINGS_KEYS.flightAssist)).toBe('manual');
    expect(loadGameSettings(storage, 'desktop', 'cinema', false).flightAssist).toBe('manual');
  });

  it('banks gently on default arcade turns, levels wings on release, and holds new heading with zero residual turn', () => {
    const testArcadeDir = (sideDir: number) => {
      const jet = createInitialFighter(`arc-${sideDir}`, 'local');
      jet.position.y = 500;
      const startHdg = headingDeg(jet.orientation);
      // Turn right (sideDir=-1) or left (sideDir=+1) for 1.0 s (no Q/E!)
      for (let i = 0; i < 60; i++) {
        stepFighter6Dof(jet, { seq: i + 1, pitch: 0, roll: -sideDir, yaw: sideDir, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.5, () => 0);
      }
      const turnBank = bankDeg(jet.orientation);
      const turnHdg = headingDeg(jet.orientation);
      expect(Math.abs(turnBank)).toBeGreaterThan(25);
      expect(Math.abs(turnBank)).toBeLessThanOrEqual(41); // Gentle bank cap, NEVER rolls upside down!
      expect(sideDir > 0 ? signedHeadingDelta(startHdg, turnHdg) : -signedHeadingDelta(startHdg, turnHdg)).toBeLessThan(-40);

      // Release steering (also simulate virtual stick release): wings level smoothly to ~0° and heading STAYS put!
      const stick = new VirtualFlightStick(0.12);
      stick.begin(1, 100, 300, 100, 300, 50);
      stick.move(1, 100 + (sideDir > 0 ? -40 : 40), 300);
      stick.end(1);
      expect(stick.x).toBe(0);
      for (let i = 0; i < 120; i++) {
        stepFighter6Dof(jet, { seq: 100 + i, pitch: 0, roll: stick.x, yaw: stick.x, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.5, () => 0);
      }
      const postBank = bankDeg(jet.orientation);
      const postHdg = headingDeg(jet.orientation);
      expect(Math.abs(postBank)).toBeLessThan(1.5);
      expect(Math.abs(signedHeadingDelta(turnHdg, postHdg))).toBeLessThan(1.5); // Zero residual turn or drift back!
      expect(jet.stallActive).toBe(false);
    };
    testArcadeDir(-1); // Right
    testArcadeDir(1);  // Left
  });

  it('keeps optional manual 360° loops, full rolls, and zero-dive alternating turns working when explicitly enabled', () => {
    const loopJet = createInitialFighter('loop-360', 'local');
    loopJet.position.y = 1400;
    loopJet.velocity = { x: 0, y: 0, z: -320 };
    let sawInverted = false;
    let returnedUpright = false;
    const up: MutableVec3 = { x: 0, y: 1, z: 0 };
    for (let i = 0; i < 360; i++) {
      stepFighter6Dof(loopJet, { seq: i + 1, pitch: 1, roll: 0, yaw: 0, throttle: 1, afterburner: true }, FIXED_DT_SEC, 0.4, () => 0, undefined, { autoLevelRoll: false });
      expect(Math.hypot(loopJet.orientation.x, loopJet.orientation.y, loopJet.orientation.z, loopJet.orientation.w)).toBeCloseTo(1, 3);
      quatRotateVec3Into(loopJet.orientation, 0, 1, 0, up);
      if (up.y < -0.8) sawInverted = true;
      if (sawInverted && up.y > 0.85) { returnedUpright = true; break; }
    }
    expect(sawInverted).toBe(true);
    expect(returnedUpright).toBe(true);

    const rollJet = createInitialFighter('roll-360', 'local');
    rollJet.position.y = 1200;
    let rollInverted = false;
    let rollRecovered = false;
    for (let i = 0; i < 240; i++) {
      stepFighter6Dof(rollJet, { seq: i + 1, pitch: 0, roll: 1, yaw: 0, throttle: 0.9, afterburner: true }, FIXED_DT_SEC, 0.4, () => 0, undefined, { autoLevelRoll: false });
      quatRotateVec3Into(rollJet.orientation, 0, 1, 0, up);
      if (up.y < -0.85) rollInverted = true;
      if (rollInverted && up.y > 0.85) { rollRecovered = true; break; }
    }
    expect(rollInverted).toBe(true);
    expect(rollRecovered).toBe(true);

    // Alternating left -> right -> left -> right reversals stay level without diving!
    const altJet = createInitialFighter('turn-alt', 'local');
    altJet.position.y = 300;
    const altFwd: MutableVec3 = { x: 0, y: 0, z: -1 };
    for (let i = 0; i < 160; i++) {
      const side = Math.floor(i / 40) % 2 === 0 ? 1 : -1;
      stepFighter6Dof(altJet, { seq: i + 1, pitch: 0, roll: -side, yaw: side, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.4, () => 0, undefined, { autoLevelRoll: false });
    }
    quatRotateVec3Into(altJet.orientation, 0, 0, -1, altFwd);
    expect(Math.abs((Math.asin(Math.max(-1, Math.min(1, altFwd.y))) * 180) / Math.PI)).toBeLessThan(2.0);
    expect(altJet.position.y).toBeGreaterThan(260);
  });

  it('synchronizes live cockpit telemetry & warnings with zero stall warnings and clears warnings on reset', () => {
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
    expect(world.flightAssist).toBe('auto-level');

    world.player.health = 18;
    world.player.fuel = 12;
    world.player.velocity = { x: 0, y: 0, z: -40 }; // Very low speed — must NOT stall!
    world.player.overGActive = true;
    world.player.gLoad = 9.5;
    world.player.overspeedActive = true;
    world.incomingWarning = true;
    world.stepFixed({ seq: 1, pitch: 0.8, roll: 0, yaw: 0, throttle: 0.1, afterburner: false }, FIXED_DT_SEC);
    expect(world.player.stallActive).toBe(false);
    expect(world.activeWarnings.some((w) => (w.code as string) === 'STALL')).toBe(false);

    const snap = world.createSnapshot();
    const tel = buildCockpitTelemetry(snap, {
      aglMeters: world.player.aglMeters,
      gLoad: world.player.gLoad,
      fuel: world.player.fuel,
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

    const rig = new SharedCameraRig();
    const particles = new ParticlePool();
    const cockpitCam = rig.update(snap.entities[0]!, snap, 'cockpit', {
      gates: [], groundTargets: [], tracers: [], particles, cameraMode: 'cockpit',
      screenShake: 0, liveryIndex: 0, lockedTargetPos: null, crashPos: null, crashTimerSec: 0,
    });
    const frontCam = rig.update(snap.entities[0]!, snap, 'front', {
      gates: [], groundTargets: [], tracers: [], particles, cameraMode: 'front',
      screenShake: 0, liveryIndex: 0, lockedTargetPos: null, crashPos: null, crashTimerSec: 0,
    });
    expect(cockpitCam.renderQuat).toEqual(snap.entities[0]!.orientationQuat);
    expect(frontCam.renderQuat).toEqual(snap.entities[0]!.orientationQuat);

    world.resetPlayer();
    expect(world.activeWarnings).toHaveLength(0);
    expect(world.incomingWarning).toBe(false);
    expect(world.player.health).toBe(100);
    expect(world.player.fuel).toBe(100);
  });
});
