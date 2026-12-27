import { describe, expect, it } from 'vitest';
import { STATE_SNAPSHOT_SCHEMA_VERSION } from '../shared/StateSnapshot';
import { quatNorm } from '../src/math/quat';
import {
  decodeStateSnapshot,
  encodeStateSnapshot,
  interpolateEntityState,
} from '../src/net/snapshotCodec';
import { createInitialFighter, stepFighter6Dof, type PilotInput } from '../src/sim/flight';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { SimulationWorld } from '../src/sim/world';

describe('Fixed-dt 6-DOF simulation & snapshot codec', () => {
  it('runs solo-offline deterministically with identical StateSnapshots for identical inputs', () => {
    const mkWorld = () =>
      new SimulationWorld({
        id: 'det-test',
        seed: 4242,
        mode: 'solo-offline',
        shardId: null,
        terrainRevision: 1,
        wfcRevision: 1,
        timeOfDayHours: 14,
        humidity: 0.7,
        turbidity: 2.5,
      });

    const wA = mkWorld();
    const wB = mkWorld();
    for (let i = 0; i < 300; i++) {
      const input: PilotInput = {
        seq: i + 1,
        pitch: i < 120 ? 0.35 : -0.2,
        roll: i > 60 && i < 180 ? 0.6 : 0,
        yaw: 0.1,
        throttle: 0.9,
        afterburner: i > 100,
      };
      wA.stepFixed(input, FIXED_DT_SEC);
      wB.stepFixed(input, FIXED_DT_SEC);
    }

    expect(wA.createSnapshot()).toEqual(wB.createSnapshot());
    const snap = wA.createSnapshot();
    const jet = snap.entities[0];
    expect(jet).toBeDefined();
    expect(snap.mode).toBe('solo-offline');
    expect(snap.shardId).toBeNull();
    expect(Math.abs(quatNorm(jet!.orientationQuat) - 1)).toBeLessThan(1e-5);
  });

  it('modulates wingtip vortices, shock diamonds, and transonic vapor cone', () => {
    const jet = createInitialFighter('vfx-jet', 'local');
    jet.position.y = 800;
    jet.velocity = { x: 0, y: 0, z: -335 }; // ~Mach 0.99 at 800 m
    stepFighter6Dof(
      jet,
      { seq: 1, pitch: 0.85, roll: 0, yaw: 0, throttle: 1, afterburner: true },
      FIXED_DT_SEC,
      0.95,
      () => 0,
    );
    expect(jet.vfx.afterburner).toBe(true);
    expect(jet.vfx.shockDiamondIntensity).toBeGreaterThan(0.5);
    expect(jet.vfx.vaporConeIntensity).toBeGreaterThan(0.2);

    // High-G pitch pull over several steps raises wingtip vortex intensity.
    for (let i = 0; i < 20; i++) {
      stepFighter6Dof(
        jet,
        { seq: i + 2, pitch: 1, roll: 0, yaw: 0, throttle: 0.85, afterburner: true },
        FIXED_DT_SEC,
        0.95,
        () => 0,
      );
    }
    expect(jet.vfx.wingtipVortexIntensity).toBeGreaterThan(0.1);
  });

  it('round-trips binary StateSnapshot and rejects schema/revision mismatches', () => {
    const world = new SimulationWorld({
      id: 'codec-test',
      seed: 9001,
      mode: 'multiplayer-shard',
      shardId: 'shard-east-1',
      terrainRevision: 3,
      wfcRevision: 7,
      timeOfDayHours: 17.25,
      humidity: 0.65,
      turbidity: 3.1,
    });
    world.stepFixed({ seq: 12, pitch: 0.2, roll: -0.4, yaw: 0.1, throttle: 0.95, afterburner: true });
    const src = world.createSnapshot();
    const encoded = encodeStateSnapshot(src);

    const decoded = decodeStateSnapshot(encoded, {
      expectedTerrainRevision: 3,
      expectedWfcRevision: 7,
    });
    expect(decoded).not.toBeNull();
    expect(decoded!.schemaVersion).toBe(STATE_SNAPSHOT_SCHEMA_VERSION);
    expect(decoded!.seed).toBe(9001);
    expect(decoded!.tick).toBe(1);
    expect(decoded!.lastProcessedInputSeq).toBe(12);
    expect(decoded!.entities.length).toBe(1);

    const srcJet = src.entities[0]!;
    const decJet = decoded!.entities[0]!;
    expect(decJet.positionMeters[2]).toBeCloseTo(srcJet.positionMeters[2], 3);
    expect(decJet.vfx.afterburner).toBe(true);
    const dot = Math.abs(
      srcJet.orientationQuat[0] * decJet.orientationQuat[0] +
        srcJet.orientationQuat[1] * decJet.orientationQuat[1] +
        srcJet.orientationQuat[2] * decJet.orientationQuat[2] +
        srcJet.orientationQuat[3] * decJet.orientationQuat[3],
    );
    expect(dot).toBeGreaterThan(0.9999);

    // Mismatched terrain revision rejected.
    expect(decodeStateSnapshot(encoded, { expectedTerrainRevision: 99 })).toBeNull();

    // Tampered schemaVersion rejected.
    const badSchema = new Uint8Array(encoded);
    new DataView(badSchema.buffer).setUint16(4, 999, true);
    expect(decodeStateSnapshot(badSchema)).toBeNull();

    // Interpolation helper returns unit quaternion and midpoint position.
    const interp = interpolateEntityState(srcJet, decJet, 0.5);
    expect(Math.abs(quatNorm(interp.orientationQuat) - 1)).toBeLessThan(1e-5);
  });
});
