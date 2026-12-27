import { describe, expect, it } from 'vitest';
import {
  LoopbackShardTransport,
  PredictionClient,
} from '../src/net/predictionClient';
import { SpatialShardServer, computeShardId } from '../src/net/shardServer';
import {
  decodeStateSnapshot,
  encodeStateSnapshot,
} from '../src/net/snapshotCodec';
import { SoloOfflineTransport } from '../src/net/transport';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { createInitialFighter, stepFighter6Dof, type PilotInput } from '../src/sim/flight';

describe('Phase 3 multiplayer sharding, AOI, codec, and reconciliation', () => {
  it('partitions entities spatially and records seamless cross-shard handoffs', () => {
    const server = new SpatialShardServer({
      seed: 1001,
      terrainRevision: 1,
      wfcRevision: 1,
      aoiRadiusMeters: 1500,
    });
    const p1 = server.addClient('player-1', 'u1', [2000, 500, 0]);
    server.addClient('near-peer', 'u2', [2400, 520, -200]);
    server.addClient('far-peer', 'u3', [9500, 500, -8000]);

    expect(computeShardId([2000, 500, 0])).toBe('s_0_0_0');
    // Interest management excludes far-peer outside 1500 m AOI radius.
    const snap = server.buildSnapshotForClient('player-1');
    expect(snap).not.toBeNull();
    expect(snap!.entities.map((e) => e.id).sort()).toEqual(['near-peer', 'player-1']);

    // Cross the +X = 2048 m cell boundary -> triggers shard handoff.
    p1.position.x = 2040;
    p1.velocity.x = 240;
    p1.velocity.z = 0;
    p1.orientation = { x: 0, y: -Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
    for (let i = 0; i < 30; i++) server.stepFixed(FIXED_DT_SEC);

    expect(server.handoffCount).toBeGreaterThanOrEqual(1);
    expect(server.getClientShard('player-1')).not.toBe('s_0_0_0');
  });

  it('round-trips multi-entity APX2 packets losslessly and rejects fuzz/truncated buffers', () => {
    const server = new SpatialShardServer({ seed: 2026, terrainRevision: 2, wfcRevision: 4 });
    server.addClient('alpha-1', 'p1', [0, 300, 0], 'jet');
    server.addClient('bravo-2', 'p2', [150, 350, -400], 'drone');
    server.stepFixed(FIXED_DT_SEC);
    const snap = server.buildSnapshotForClient('alpha-1')!;
    const bytes = encodeStateSnapshot(snap);
    const decoded = decodeStateSnapshot(bytes, { expectedTerrainRevision: 2, expectedWfcRevision: 4 });
    expect(decoded).not.toBeNull();
    expect(decoded!.shardId).toBe(snap.shardId);
    expect(decoded!.entities.map((e) => e.id)).toEqual(snap.entities.map((e) => e.id));
    expect(decoded!.atmosphere.sunDirection[2]).toBeCloseTo(snap.atmosphere.sunDirection[2], 4);

    // Truncated packet & corrupted magic rejected without throwing.
    expect(decodeStateSnapshot(bytes.subarray(0, 20))).toBeNull();
    const corrupt = new Uint8Array(bytes);
    corrupt[0] = 0xff;
    expect(decodeStateSnapshot(corrupt)).toBeNull();

    // NaN payload rejected.
    const nanBuf = new Uint8Array(bytes);
    new DataView(nanBuf.buffer).setFloat32(72 + 24, Number.NaN, true);
    expect(decodeStateSnapshot(nanBuf)).toBeNull();
  });

  it('converges client prediction & SLERP remote interpolation under RTT, jitter, and packet loss', () => {
    const server = new SpatialShardServer({ seed: 555, terrainRevision: 1, wfcRevision: 1 });
    server.addClient('player-1', 'local', [0, 400, 0], 'jet');
    server.addClient('peer-2', 'remote', [120, 420, -300], 'drone');

    const transport = new LoopbackShardTransport({
      server,
      clientId: 'player-1',
      rttMs: 80,
      jitterMs: 15,
      dropRate: 0.1,
      seed: 555,
    });
    const predictor = new PredictionClient('player-1', 0.72, () => 0);
    const localPlayer = createInitialFighter('player-1', 'local');
    localPlayer.position = { x: 0, y: 400, z: 0 };

    for (let t = 1; t <= 120; t++) {
      const input: PilotInput = {
        seq: t,
        pitch: Math.sin(t * 0.05) * 0.2,
        roll: 0.15,
        yaw: 0.05,
        throttle: 0.9,
        afterburner: t > 30,
      };
      stepFighter6Dof(localPlayer, input, FIXED_DT_SEC, 0.72, () => 0);
      predictor.recordPredictedInput(input);
      transport.sendInput(input);
      transport.tickNetwork(FIXED_DT_SEC);

      const snap = transport.pollSnapshot();
      if (snap) {
        predictor.reconcileLocal(localPlayer, snap);
        predictor.ingestRemoteEntities(snap);
      }
    }

    const stats = transport.getStats();
    expect(stats.packetsSent).toBe(120);
    expect(stats.packetsReceived).toBeGreaterThan(10);
    expect(predictor.lastReconciliationErrorMeters).toBeLessThan(15);

    const remotes = predictor.sampleRemoteEntities(2.0);
    expect(remotes.length).toBe(1);
    expect(remotes[0]?.id).toBe('peer-2');
    transport.dispose();
  });

  it('provides zero-dependency SoloOfflineTransport with zero packets', () => {
    const solo = new SoloOfflineTransport();
    solo.sendInput({ seq: 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.7, afterburner: false });
    expect(solo.pollSnapshot()).toBeNull();
    expect(solo.getStats()).toEqual({
      connected: true,
      rttMs: 0,
      packetsSent: 0,
      packetsReceived: 0,
      shardId: null,
    });
    solo.dispose();
  });
});
