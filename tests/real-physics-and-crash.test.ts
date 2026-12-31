import { describe, expect, it } from 'vitest';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { createInitialFighter, stepFighter6Dof } from '../src/sim/flight';
import { SimulationWorld } from '../src/sim/world';

describe('Arcade 6-DOF flight, G-load, GPWS warnings, and crash physics (stall removed)', () => {
  it('accelerates in a dive and bleeds energy/speed in a steep climb (gravity & induced drag)', () => {
    const climber = createInitialFighter('climb', 'local');
    const diver = createInitialFighter('dive', 'local');
    climber.position.y = 800;
    diver.position.y = 1400;
    climber.velocity = { x: 0, y: 0, z: -240 };
    diver.velocity = { x: 0, y: 0, z: -240 };

    // Hold realistic ~45 deg climb vs ~45 deg dive for 2.5 s so gravity & thrust exchange real energy!
    for (let i = 0; i < 150; i++) {
      const pCmd = i < 32 ? 0.65 : 0;
      stepFighter6Dof(climber, { seq: i, pitch: pCmd, roll: 0, yaw: 0, throttle: 0.25, afterburner: false }, FIXED_DT_SEC, 0.7, () => 0);
      stepFighter6Dof(diver, { seq: i, pitch: -pCmd, roll: 0, yaw: 0, throttle: 0.95, afterburner: true }, FIXED_DT_SEC, 0.7, () => 0);
    }
    const climbSpd = Math.hypot(climber.velocity.x, climber.velocity.y, climber.velocity.z);
    const diveSpd = Math.hypot(diver.velocity.x, diver.velocity.y, diver.velocity.z);
    expect(climbSpd).toBeLessThan(235);
    expect(diveSpd).toBeGreaterThan(260);
    expect(diveSpd).toBeGreaterThan(climbSpd + 45);
  });

  it('never stalls at low airspeed or steep climbs while preserving Over-G/blackout telemetry', () => {
    const slowJet = createInitialFighter('slow', 'local');
    slowJet.position.y = 900;
    slowJet.velocity = { x: 0, y: 0, z: -45 };
    for (let i = 0; i < 60; i++) {
      stepFighter6Dof(slowJet, { seq: i + 1, pitch: 0.85, roll: 0, yaw: 0, throttle: 0.1, afterburner: false }, FIXED_DT_SEC, 0.6, () => 0);
      expect(slowJet.stallActive).toBe(false);
    }

    const gJet = createInitialFighter('g', 'local');
    gJet.position.y = 1200;
    gJet.velocity = { x: 0, y: 0, z: -480 };
    for (let i = 0; i < 90; i++) {
      stepFighter6Dof(gJet, { seq: i + 1, pitch: 1, roll: 0, yaw: 0, throttle: 1, afterburner: true }, FIXED_DT_SEC, 0.6, () => 0);
    }
    expect(Math.abs(gJet.gLoad)).toBeGreaterThan(6.5);
    expect(gJet.blackoutFactor).toBeGreaterThan(0.05);
  });

  it('crashes on Ocean Splashdown, emits GPWS PULL UP before impact, and resets cleanly', () => {
    const world = new SimulationWorld({
      id: 'crash-ocean',
      seed: 42,
      sortie: 'ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 15.15,
      humidity: 0.6,
      turbidity: 2.4,
      terrainHeightAt: () => 40,
      waterLevelMeters: 90,
    });
    let sawPullUp = false;
    for (let i = 0; i < 360 && world.player.alive; i++) {
      world.stepFixed({ seq: i + 1, pitch: -0.9, roll: 0, yaw: 0, throttle: 0.9, afterburner: true }, FIXED_DT_SEC);
      if (world.activeWarnings.some((w) => w.code === 'PULL_UP')) sawPullUp = true;
    }
    expect(sawPullUp).toBe(true);
    expect(world.player.alive).toBe(false);
    expect(world.crashReason).toBe('OCEAN SPLASHDOWN');
    expect(world.drainEvents().some((e) => e.kind === 'splashdown')).toBe(true);

    world.resetPlayer();
    expect(world.player.alive).toBe(true);
    expect(world.crashReason).toBeNull();
    expect(world.player.fuel).toBe(100);
  });

  it('detects real Terrain Impact and Naval Carrier collision crashes', () => {
    const landWorld = new SimulationWorld({
      id: 'crash-land',
      seed: 7,
      sortie: 'sunset-canyon',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 17.28,
      humidity: 0.8,
      turbidity: 3.0,
      terrainHeightAt: () => 120,
      waterLevelMeters: null,
    });
    for (let i = 0; i < 360 && landWorld.player.alive; i++) {
      landWorld.stepFixed({ seq: i + 1, pitch: -1, roll: 0, yaw: 0, throttle: 0.9, afterburner: true }, FIXED_DT_SEC);
    }
    expect(landWorld.player.alive).toBe(false);
    expect(landWorld.crashReason).toBe('TERRAIN IMPACT');

    const seaWorld = new SimulationWorld({
      id: 'crash-ship',
      seed: 9,
      sortie: 'ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 15.15,
      humidity: 0.6,
      turbidity: 2.4,
      terrainHeightAt: () => 40,
      waterLevelMeters: 90,
    });
    const carrier = seaWorld.groundTargets.find((g) => g.kind === 'carrier')!;
    seaWorld.player.position = { x: carrier.position[0], y: carrier.position[1] + 10, z: carrier.position[2] };
    seaWorld.stepFixed({ seq: 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.8, afterburner: false }, FIXED_DT_SEC);
    expect(seaWorld.player.alive).toBe(false);
    expect(seaWorld.crashReason).toBe('NAVAL COLLISION');
  });
});
