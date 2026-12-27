import {
  STATE_SNAPSHOT_SCHEMA_VERSION,
  type EntityKind,
  type EntityState,
  type SimulationMode,
  type StateSnapshot,
} from '../../shared/StateSnapshot';
import {
  packQuatSmallestThree,
  quatSlerpInto,
  unpackQuatSmallestThreeInto,
  type MutableQuat,
} from '../math/quat';

const MAGIC = 0x41505831; // 'APX1'
const HEADER_BYTES = 48;
const ENTITY_BYTES = 64;

const KIND_TO_BYTE: Record<EntityKind, number> = {
  jet: 0,
  missile: 1,
  countermeasure: 2,
  drone: 3,
};

const BYTE_TO_KIND: readonly EntityKind[] = ['jet', 'missile', 'countermeasure', 'drone'];

export interface SnapshotDecodeValidation {
  readonly expectedTerrainRevision?: number | undefined;
  readonly expectedWfcRevision?: number | undefined;
}

export function getSnapshotByteSize(entityCount: number): number {
  return HEADER_BYTES + entityCount * ENTITY_BYTES;
}

/**
 * Encodes a StateSnapshot into a compact little-endian binary packet with smallest-three
 * quantized quaternions. Pass a reusable ArrayBuffer to avoid per-tick heap allocations.
 */
export function encodeStateSnapshot(
  snapshot: StateSnapshot,
  targetBuffer?: ArrayBuffer,
): Uint8Array {
  const byteSize = getSnapshotByteSize(snapshot.entities.length);
  const buffer =
    targetBuffer && targetBuffer.byteLength >= byteSize
      ? targetBuffer
      : new ArrayBuffer(byteSize);
  const view = new DataView(buffer, 0, byteSize);

  view.setUint32(0, MAGIC, true);
  view.setUint16(4, snapshot.schemaVersion, true);
  view.setUint8(6, snapshot.mode === 'multiplayer-shard' ? 1 : 0);
  view.setUint8(7, snapshot.entities.length & 0xff);
  view.setUint32(8, snapshot.seed >>> 0, true);
  view.setUint32(12, snapshot.tick >>> 0, true);
  view.setFloat32(16, snapshot.simTimeSec, true);
  view.setFloat32(20, snapshot.fixedDtSec, true);
  view.setInt32(24, snapshot.lastProcessedInputSeq ?? -1, true);
  view.setUint16(28, snapshot.terrainRevision & 0xffff, true);
  view.setUint16(30, snapshot.wfcRevision & 0xffff, true);
  view.setFloat32(32, snapshot.atmosphere.timeOfDayHours, true);
  view.setFloat32(36, snapshot.atmosphere.turbidity, true);
  view.setFloat32(40, snapshot.atmosphere.humidity, true);
  view.setFloat32(44, snapshot.atmosphere.sunDirection[1], true);

  let offset = HEADER_BYTES;
  for (let i = 0; i < snapshot.entities.length; i++) {
    const e = snapshot.entities[i];
    if (!e) continue;
    view.setUint32(offset + 0, i >>> 0, true);
    view.setUint8(offset + 4, KIND_TO_BYTE[e.kind]);
    view.setUint8(offset + 5, (e.alive ? 1 : 0) | (e.vfx.afterburner ? 2 : 0));
    view.setUint16(offset + 6, Math.round(e.health * 100), true);
    view.setFloat32(offset + 8, e.positionMeters[0], true);
    view.setFloat32(offset + 12, e.positionMeters[1], true);
    view.setFloat32(offset + 16, e.positionMeters[2], true);
    view.setFloat32(offset + 20, e.velocityMps[0], true);
    view.setFloat32(offset + 24, e.velocityMps[1], true);
    view.setFloat32(offset + 28, e.velocityMps[2], true);
    view.setUint32(offset + 32, packQuatSmallestThree(e.orientationQuat), true);
    view.setFloat32(offset + 36, e.angularVelocityRadPerSec[0], true);
    view.setFloat32(offset + 40, e.angularVelocityRadPerSec[1], true);
    view.setFloat32(offset + 44, e.angularVelocityRadPerSec[2], true);
    view.setFloat32(offset + 48, e.throttle, true);
    view.setFloat32(offset + 52, e.vfx.mach, true);
    view.setFloat32(offset + 56, e.vfx.wingtipVortexIntensity, true);
    view.setFloat32(offset + 60, e.vfx.vaporConeIntensity, true);
    offset += ENTITY_BYTES;
  }

  return new Uint8Array(buffer, 0, byteSize);
}

const _qUnpack: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };

export function decodeStateSnapshot(
  bytes: Uint8Array,
  validation?: SnapshotDecodeValidation,
): StateSnapshot | null {
  if (bytes.byteLength < HEADER_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC) return null;

  const schemaVersion = view.getUint16(4, true);
  if (schemaVersion !== STATE_SNAPSHOT_SCHEMA_VERSION) return null;

  const modeByte = view.getUint8(6);
  const mode: SimulationMode = modeByte === 1 ? 'multiplayer-shard' : 'solo-offline';
  const entityCount = view.getUint8(7);
  if (bytes.byteLength < getSnapshotByteSize(entityCount)) return null;

  const terrainRevision = view.getUint16(28, true);
  const wfcRevision = view.getUint16(30, true);
  if (
    validation?.expectedTerrainRevision !== undefined &&
    terrainRevision !== validation.expectedTerrainRevision
  ) {
    return null;
  }
  if (
    validation?.expectedWfcRevision !== undefined &&
    wfcRevision !== validation.expectedWfcRevision
  ) {
    return null;
  }

  const seed = view.getUint32(8, true);
  const tick = view.getUint32(12, true);
  const simTimeSec = view.getFloat32(16, true);
  const fixedDtSec = view.getFloat32(20, true);
  const seqRaw = view.getInt32(24, true);
  const timeOfDayHours = view.getFloat32(32, true);
  const turbidity = view.getFloat32(36, true);
  const humidity = view.getFloat32(40, true);
  const sunY = view.getFloat32(44, true);
  const sunHoriz = Math.sqrt(Math.max(0, 1 - sunY * sunY));

  const entities: EntityState[] = [];
  let offset = HEADER_BYTES;
  for (let i = 0; i < entityCount; i++) {
    const slot = view.getUint32(offset + 0, true);
    const kindByte = view.getUint8(offset + 4);
    const flags = view.getUint8(offset + 5);
    const health = view.getUint16(offset + 6, true) / 100;
    unpackQuatSmallestThreeInto(view.getUint32(offset + 32, true), _qUnpack);

    const afterburner = (flags & 2) !== 0;
    const throttle = view.getFloat32(offset + 48, true);
    const mach = view.getFloat32(offset + 52, true);

    entities.push({
      id: `entity-${slot}`,
      ownerId: 'remote',
      kind: BYTE_TO_KIND[kindByte] ?? 'jet',
      positionMeters: [
        view.getFloat32(offset + 8, true),
        view.getFloat32(offset + 12, true),
        view.getFloat32(offset + 16, true),
      ],
      velocityMps: [
        view.getFloat32(offset + 20, true),
        view.getFloat32(offset + 24, true),
        view.getFloat32(offset + 28, true),
      ],
      orientationQuat: [_qUnpack.x, _qUnpack.y, _qUnpack.z, _qUnpack.w],
      angularVelocityRadPerSec: [
        view.getFloat32(offset + 36, true),
        view.getFloat32(offset + 40, true),
        view.getFloat32(offset + 44, true),
      ],
      throttle,
      health,
      alive: (flags & 1) !== 0,
      vfx: {
        wingtipVortexIntensity: view.getFloat32(offset + 56, true),
        shockDiamondIntensity: afterburner ? Math.min(1, 0.35 + 0.65 * throttle) : 0,
        shockDiamondFrequency: afterburner ? 2.5 + mach * 1.4 : 0,
        afterburner,
        vaporConeIntensity: view.getFloat32(offset + 60, true),
        mach,
        angleOfAttackRad: 0,
      },
    });
    offset += ENTITY_BYTES;
  }

  return {
    schemaVersion: STATE_SNAPSHOT_SCHEMA_VERSION,
    id: `decoded:t${tick}`,
    seed,
    mode,
    shardId: mode === 'multiplayer-shard' ? 'shard-0' : null,
    tick,
    simTimeSec,
    fixedDtSec,
    lastProcessedInputSeq: seqRaw >= 0 ? seqRaw : null,
    terrainRevision,
    wfcRevision,
    atmosphere: {
      sunDirection: [sunHoriz, sunY, 0],
      timeOfDayHours,
      turbidity,
      humidity,
    },
    entities,
  };
}

const _interpQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };

/** Interpolates between two EntityStates using shortest-arc quaternion SLERP. */
export function interpolateEntityState(
  from: EntityState,
  to: EntityState,
  alpha: number,
): EntityState {
  const t = Math.max(0, Math.min(1, alpha));
  quatSlerpInto(from.orientationQuat, to.orientationQuat, t, _interpQuat);
  return {
    ...to,
    positionMeters: [
      from.positionMeters[0] + (to.positionMeters[0] - from.positionMeters[0]) * t,
      from.positionMeters[1] + (to.positionMeters[1] - from.positionMeters[1]) * t,
      from.positionMeters[2] + (to.positionMeters[2] - from.positionMeters[2]) * t,
    ],
    velocityMps: [
      from.velocityMps[0] + (to.velocityMps[0] - from.velocityMps[0]) * t,
      from.velocityMps[1] + (to.velocityMps[1] - from.velocityMps[1]) * t,
      from.velocityMps[2] + (to.velocityMps[2] - from.velocityMps[2]) * t,
    ],
    orientationQuat: [_interpQuat.x, _interpQuat.y, _interpQuat.z, _interpQuat.w],
  };
}
