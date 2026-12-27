import type { EntityState, SimulationMode, StateSnapshot } from '../../shared/StateSnapshot';
import { createSeededRng, type SeededRng } from '../math/prng';
import { quatSlerpInto, vec3Length, type MutableQuat } from '../math/quat';
import { FIXED_DT_SEC } from '../sim/constants';
import {
  stepFighter6Dof,
  type MutableEntityState,
  type PilotInput,
} from '../sim/flight';
import { SpatialShardServer } from './shardServer';
import {
  decodeStateSnapshot,
  encodeStateSnapshot,
  interpolateEntityState,
} from './snapshotCodec';
import type { NetTransport, TransportStats } from './transport';

interface TimedEntitySample {
  readonly simTimeSec: number;
  readonly entity: EntityState;
}

/**
 * Client-side prediction, bounded reconciliation smoothing, and timestamped remote-entity
 * interpolation buffer using shortest-arc quaternion SLERP.
 */
export class PredictionClient {
  public readonly localEntityId: string;
  public lastReconciliationErrorMeters = 0;

  private readonly pendingInputs: PilotInput[] = [];
  private readonly maxPending = 128;
  private readonly remoteBuffers = new Map<string, TimedEntitySample[]>();
  private readonly maxSamplesPerEntity = 6;
  private readonly interpDelaySec = 0.08;
  private readonly maxExtrapSec = 0.15;
  private readonly teleportSnapMeters = 45;
  private readonly humidity: number;
  private readonly terrainHeightAt: (x: number, z: number) => number;
  private readonly tmpQ: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };

  constructor(
    localEntityId: string,
    humidity: number,
    terrainHeightAt: (x: number, z: number) => number,
  ) {
    this.localEntityId = localEntityId;
    this.humidity = humidity;
    this.terrainHeightAt = terrainHeightAt;
  }

  public get pendingInputCount(): number {
    return this.pendingInputs.length;
  }

  public recordPredictedInput(input: PilotInput): void {
    this.pendingInputs.push(input);
    if (this.pendingInputs.length > this.maxPending) {
      this.pendingInputs.shift();
    }
  }

  /** Reconciles predicted local fighter against authoritative server snapshot + replays pending inputs. */
  public reconcileLocal(localState: MutableEntityState, snapshot: StateSnapshot): void {
    const ackSeq = snapshot.lastProcessedInputSeq ?? 0;
    while (this.pendingInputs.length > 0 && (this.pendingInputs[0]?.seq ?? 0) <= ackSeq) {
      this.pendingInputs.shift();
    }

    const auth = snapshot.entities.find((e) => e.id === this.localEntityId);
    if (!auth) return;

    const replay: MutableEntityState = {
      id: localState.id,
      ownerId: localState.ownerId,
      kind: auth.kind,
      position: { x: auth.positionMeters[0], y: auth.positionMeters[1], z: auth.positionMeters[2] },
      velocity: { x: auth.velocityMps[0], y: auth.velocityMps[1], z: auth.velocityMps[2] },
      orientation: {
        x: auth.orientationQuat[0],
        y: auth.orientationQuat[1],
        z: auth.orientationQuat[2],
        w: auth.orientationQuat[3],
      },
      angularVelocity: {
        x: auth.angularVelocityRadPerSec[0],
        y: auth.angularVelocityRadPerSec[1],
        z: auth.angularVelocityRadPerSec[2],
      },
      throttle: auth.throttle,
      health: auth.health,
      alive: auth.alive,
      gLoad: localState.gLoad,
      fuel: localState.fuel,
      stallActive: localState.stallActive,
      overGActive: localState.overGActive,
      overspeedActive: localState.overspeedActive,
      blackoutFactor: localState.blackoutFactor,
      redoutFactor: localState.redoutFactor,
      aglMeters: localState.aglMeters,
      timeToImpactSec: localState.timeToImpactSec,
      vfx: { ...auth.vfx },
    };

    for (const pending of this.pendingInputs) {
      stepFighter6Dof(replay, pending, FIXED_DT_SEC, this.humidity, this.terrainHeightAt);
    }

    const errX = replay.position.x - localState.position.x;
    const errY = replay.position.y - localState.position.y;
    const errZ = replay.position.z - localState.position.z;
    const errMag = vec3Length(errX, errY, errZ);
    this.lastReconciliationErrorMeters = errMag;

    const alpha = errMag > this.teleportSnapMeters ? 1.0 : 0.25;
    localState.position.x += errX * alpha;
    localState.position.y += errY * alpha;
    localState.position.z += errZ * alpha;
    localState.velocity.x += (replay.velocity.x - localState.velocity.x) * alpha;
    localState.velocity.y += (replay.velocity.y - localState.velocity.y) * alpha;
    localState.velocity.z += (replay.velocity.z - localState.velocity.z) * alpha;
    quatSlerpInto(
      [localState.orientation.x, localState.orientation.y, localState.orientation.z, localState.orientation.w],
      [replay.orientation.x, replay.orientation.y, replay.orientation.z, replay.orientation.w],
      alpha,
      this.tmpQ,
    );
    localState.orientation.x = this.tmpQ.x;
    localState.orientation.y = this.tmpQ.y;
    localState.orientation.z = this.tmpQ.z;
    localState.orientation.w = this.tmpQ.w;
  }

  /** Pushes remote entities from an incoming snapshot into timestamped SLERP interpolation buffers. */
  public ingestRemoteEntities(snapshot: StateSnapshot): void {
    for (const e of snapshot.entities) {
      if (e.id === this.localEntityId) continue;
      let buf = this.remoteBuffers.get(e.id);
      if (!buf) {
        buf = [];
        this.remoteBuffers.set(e.id, buf);
      }
      const last = buf[buf.length - 1];
      if (!last || snapshot.simTimeSec > last.simTimeSec) {
        buf.push({ simTimeSec: snapshot.simTimeSec, entity: e });
        if (buf.length > this.maxSamplesPerEntity) buf.shift();
      }
    }
  }

  /** Samples smoothed/interpolated remote entity states at renderTimeSec (bounded extrapolation on loss). */
  public sampleRemoteEntities(renderTimeSec: number): EntityState[] {
    const targetTime = renderTimeSec - this.interpDelaySec;
    const out: EntityState[] = [];
    for (const buf of this.remoteBuffers.values()) {
      const len = buf.length;
      if (len === 0) continue;
      const latest = buf[len - 1];
      if (!latest) continue;
      if (len === 1 || targetTime >= latest.simTimeSec) {
        const dtExtrap = Math.max(0, Math.min(this.maxExtrapSec, targetTime - latest.simTimeSec));
        const e = latest.entity;
        out.push({
          ...e,
          positionMeters: [
            e.positionMeters[0] + e.velocityMps[0] * dtExtrap,
            e.positionMeters[1] + e.velocityMps[1] * dtExtrap,
            e.positionMeters[2] + e.velocityMps[2] * dtExtrap,
          ],
        });
        continue;
      }
      let prev = buf[0] ?? latest;
      let next = latest;
      for (let i = 0; i < len - 1; i++) {
        const a = buf[i];
        const b = buf[i + 1];
        if (!a || !b) continue;
        if (targetTime >= a.simTimeSec && targetTime <= b.simTimeSec) {
          prev = a;
          next = b;
          break;
        }
      }
      const span = Math.max(next.simTimeSec - prev.simTimeSec, 1e-4);
      const alpha = (targetTime - prev.simTimeSec) / span;
      out.push(interpolateEntityState(prev.entity, next.entity, alpha));
    }
    return out;
  }

  public clear(): void {
    this.pendingInputs.length = 0;
    this.remoteBuffers.clear();
  }
}

interface DelayedPacket {
  readonly deliverAtSec: number;
  readonly bytes: Uint8Array;
}

/**
 * Deterministic in-memory loopback transport routing binary APX2 packets between client and
 * SpatialShardServer with configurable RTT, jitter, and packet drop rate for offline MP testing.
 */
export class LoopbackShardTransport implements NetTransport {
  public readonly mode: SimulationMode = 'multiplayer-shard';
  public readonly server: SpatialShardServer;
  private readonly clientId: string;
  private readonly rttSec: number;
  private readonly jitterSec: number;
  private readonly dropRate: number;
  private readonly rng: SeededRng;
  private readonly downlinkQueue: DelayedPacket[] = [];
  private readonly encodeBuf = new ArrayBuffer(8192);
  private simClockSec = 0;
  private lastSnapshotTickSent = -1;
  private packetsSent = 0;
  private packetsReceived = 0;
  private readonly terrainRevision: number;
  private readonly wfcRevision: number;

  constructor(options: {
    readonly server: SpatialShardServer;
    readonly clientId: string;
    readonly rttMs?: number | undefined;
    readonly jitterMs?: number | undefined;
    readonly dropRate?: number | undefined;
    readonly seed?: number | undefined;
  }) {
    this.server = options.server;
    this.clientId = options.clientId;
    this.terrainRevision = options.server.terrainRevision;
    this.wfcRevision = options.server.wfcRevision;
    this.rttSec = Math.max(0, (options.rttMs ?? 60) / 1000);
    this.jitterSec = Math.max(0, (options.jitterMs ?? 10) / 1000);
    this.dropRate = Math.max(0, Math.min(0.95, options.dropRate ?? 0));
    this.rng = createSeededRng(options.seed ?? 99123);
  }

  public sendInput(input: PilotInput): void {
    this.server.queueInput(this.clientId, input);
    this.packetsSent += 1;
  }

  /** Steps authoritative shard server and delivers snapshots at ~20 Hz (every 3 fixed ticks). */
  public tickNetwork(dtSec: number = FIXED_DT_SEC): void {
    this.simClockSec += dtSec;
    this.server.stepFixed(dtSec);
    if (this.server.tick - this.lastSnapshotTickSent >= 3) {
      this.lastSnapshotTickSent = this.server.tick;
      if (this.rng.next() >= this.dropRate) {
        const snap = this.server.buildSnapshotForClient(this.clientId);
        if (snap) {
          const view = encodeStateSnapshot(snap, this.encodeBuf);
          const copy = new Uint8Array(view.byteLength);
          copy.set(view);
          const jitter = (this.rng.next() * 2 - 1) * this.jitterSec;
          this.downlinkQueue.push({
            deliverAtSec: this.simClockSec + Math.max(0, this.rttSec * 0.5 + jitter),
            bytes: copy,
          });
        }
      }
    }
  }

  public pollSnapshot(): StateSnapshot | null {
    let latest: StateSnapshot | null = null;
    while (this.downlinkQueue.length > 0) {
      const head = this.downlinkQueue[0];
      if (!head || head.deliverAtSec > this.simClockSec) break;
      this.downlinkQueue.shift();
      const decoded = decodeStateSnapshot(head.bytes, {
        expectedTerrainRevision: this.terrainRevision,
        expectedWfcRevision: this.wfcRevision,
      });
      if (decoded) {
        latest = decoded;
        this.packetsReceived += 1;
      }
    }
    return latest;
  }

  public getStats(): TransportStats {
    return {
      connected: true,
      rttMs: Math.round(this.rttSec * 1000),
      packetsSent: this.packetsSent,
      packetsReceived: this.packetsReceived,
      shardId: this.server.getClientShard(this.clientId),
    };
  }

  public dispose(): void {
    this.downlinkQueue.length = 0;
  }
}
