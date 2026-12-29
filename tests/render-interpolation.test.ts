import { describe, expect, it } from 'vitest';
import { quatNorm } from '../src/math/quat';
import { FIXED_DT_SEC, GAME_TIME_SCALE } from '../src/sim/constants';
import { SimulationWorld } from '../src/sim/world';

function createOceanWorld(): SimulationWorld {
  return new SimulationWorld({
    id: 'interp-test',
    seed: 1234,
    sortie: 'ocean-strike',
    missionId: 'm1-ocean-strike',
    mode: 'solo-offline',
    shardId: null,
    terrainRevision: 1,
    wfcRevision: 1,
    timeOfDayHours: 15.15,
    humidity: 0.62,
    turbidity: 2.4,
    terrainHeightAt: () => 0,
    spawnAiCount: 2,
  });
}

describe('Render snapshot interpolation', () => {
  it('advances rendered position and simTimeSec smoothly between fixed physics ticks at 144 Hz', () => {
    const world = createOceanWorld();
    const input = { seq: 1, pitch: 0.05, roll: 0.2, yaw: 0, throttle: 0.9, afterburner: true };

    // Simulate 144 Hz frames with GAME_TIME_SCALE=0.58; physics only ticks ~35 times/sec,
    // yet rendered poses must progress smoothly on every single frame without duplicate plateaus.
    const dt144 = (1 / 144) * GAME_TIME_SCALE;
    const zHistory: number[] = [];
    const tHistory: number[] = [];
    for (let f = 0; f < 30; f++) {
      world.advanceFrame(dt144, { ...input, seq: f + 1 });
      const snap = world.createRenderSnapshot(world.interpolationAlpha);
      const p = snap.entities[0]!;
      expect(quatNorm(p.orientationQuat)).toBeCloseTo(1, 4);
      zHistory.push(p.positionMeters[2]);
      tHistory.push(snap.simTimeSec);
    }

    // After the first physics step occurs, every subsequent 144 Hz frame must advance forward monotonically.
    const firstMoveIdx = tHistory.findIndex((t) => t > 0);
    expect(firstMoveIdx).toBeGreaterThan(0);
    for (let i = firstMoveIdx + 1; i < tHistory.length; i++) {
      expect(tHistory[i]!).toBeGreaterThan(tHistory[i - 1]!);
      expect(zHistory[i]!).toBeLessThan(zHistory[i - 1]!);
    }
  });

  it('keeps deterministic createSnapshot() untouched and interpolates moving ships and tracers', () => {
    const world = createOceanWorld();
    const input = { seq: 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.85, afterburner: true };
    world.fireCannon();
    world.stepFixed(input, FIXED_DT_SEC);

    const exact = world.createSnapshot();
    const mid = world.createRenderSnapshot(0.5);
    expect(mid.simTimeSec).toBeLessThan(exact.simTimeSec);
    expect(mid.simTimeSec).toBeCloseTo(exact.simTimeSec - FIXED_DT_SEC * 0.5, 6);

    const shipMid = world.getInterpolatedGroundTargets(0.5).find((g) => g.kind === 'carrier')!;
    const shipExact = world.groundTargets.find((g) => g.kind === 'carrier')!;
    expect(shipMid.position[0]).not.toEqual(shipExact.position[0]);

    const trMid = world.getInterpolatedTracers(0.5)[0]!;
    const trExact = world.tracers[0]!;
    expect(trMid.z).toBeGreaterThan(trExact.z);

    // After resetPlayer(), prev state snaps immediately so no rubber-band smear occurs.
    world.resetPlayer();
    const afterResetMid = world.createRenderSnapshot(0.25);
    const afterResetExact = world.createSnapshot();
    expect(afterResetMid.entities[0]!.positionMeters).toEqual(afterResetExact.entities[0]!.positionMeters);
  });
});
