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

const MAGIC = 0x41505832; // 'APX2' (multi-entity + lossless ASCII IDs + full sunDir)
const HEADER_BYTES = 72;
const ENTITY_BYTES = 84;
const MAX_ENTITIES_PER_SNAPSHOT = 64;
const SHARD_ID_BYTES = 16;
const ENTITY_ID_BYTES = 12;
const OWNER_ID_BYTES = 8;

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
  const clamped = Math.max(0, Math.min(MAX_ENTITIES_PER_SNAPSHOT, entityCount));
  return HEADER_BYTES + clamped * ENTITY_BYTES;
}

function writeFixedAscii(
  bytes: Uint8Array,
  offset: number,
  maxLen: number,
  text: string,
): void {
  const len = Math.min(text.length, maxLen);
  for (let i = 0; i < maxLen; i++) {
    bytes[offset + i] = i < len ? text.charCodeAt(i) & 0x7f : 0;
  }
}

function readFixedAscii(bytes: Uint8Array, offset: number, maxLen: number): string {
  let out = '';
  for (let i = 0; i < maxLen; i++) {
    const ch = bytes[offset + i] ?? 0;
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out;
}

/**
 * Encodes a multi-entity StateSnapshot into a compact little-endian binary packet with
 * smallest-three quantized quaternions, lossless ASCII IDs, and full sun direction.
 * Pass a reusable ArrayBuffer to avoid per-tick heap allocations.
 */
export function encodeStateSnapshot(
  snapshot: StateSnapshot,
  targetBuffer?: ArrayBuffer,
): Uint8Array {
  const entityCount = Math.min(snapshot.entities.length, MAX_ENTITIES_PER_SNAPSHOT);
  const byteSize = getSnapshotByteSize(entityCount);
  const buffer =
    targetBuffer && targetBuffer.byteLength >= byteSize
      ? targetBuffer
      : new ArrayBuffer(byteSize);
  const bytes = new Uint8Array(buffer, 0, byteSize);
  const view = new DataView(buffer, 0, byteSize);

  view.setUint32(0, MAGIC, true);
  view.setUint16(4, snapshot.schemaVersion, true);
  view.setUint8(6, snapshot.mode === 'multiplayer-shard' ? 1 : 0);
  view.setUint8(7, entityCount);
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
  view.setFloat32(44, snapshot.atmosphere.sunDirection[0], true);
  view.setFloat32(48, snapshot.atmosphere.sunDirection[1], true);
  view.setFloat32(52, snapshot.atmosphere.sunDirection[2], true);
  writeFixedAscii(bytes, 56, SHARD_ID_BYTES, snapshot.shardId ?? '');

  let offset = HEADER_BYTES;
  for (let i = 0; i < entityCount; i++) {
    const e = snapshot.entities[i];
    if (!e) continue;
    writeFixedAscii(bytes, offset + 0, ENTITY_ID_BYTES, e.id);
    writeFixedAscii(bytes, offset + 12, OWNER_ID_BYTES, e.ownerId);
    view.setUint8(offset + 20, KIND_TO_BYTE[e.kind]);
    view.setUint8(offset + 21, (e.alive ? 1 : 0) | (e.vfx.afterburner ? 2 : 0));
    view.setUint16(offset + 22, Math.max(0, Math.min(65535, Math.round(e.health * 100))), true);
    view.setFloat32(offset + 24, e.positionMeters[0], true);
    view.setFloat32(offset + 28, e.positionMeters[1], true);
    view.setFloat32(offset + 32, e.positionMeters[2], true);
    view.setFloat32(offset + 36, e.velocityMps[0], true);
    view.setFloat32(offset + 40, e.velocityMps[1], true);
    view.setFloat32(offset + 44, e.velocityMps[2], true);
    view.setUint32(offset + 48, packQuatSmallestThree(e.orientationQuat), true);
    view.setFloat32(offset + 52, e.angularVelocityRadPerSec[0], true);
    view.setFloat32(offset + 56, e.angularVelocityRadPerSec[1], true);
    view.setFloat32(offset + 60, e.angularVelocityRadPerSec[2], true);
    view.setFloat32(offset + 64, e.throttle, true);
    view.setFloat32(offset + 68, e.vfx.mach, true);
    view.setFloat32(offset + 72, e.vfx.wingtipVortexIntensity, true);
    view.setFloat32(offset + 76, e.vfx.vaporConeIntensity, true);
    view.setFloat32(offset + 80, e.vfx.shockDiamondIntensity, true);
    offset += ENTITY_BYTES;
  }

  return bytes;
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
  if (entityCount > MAX_ENTITIES_PER_SNAPSHOT) return null;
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
  if (!Number.isFinite(simTimeSec) || !Number.isFinite(fixedDtSec) || fixedDtSec <= 0) {
    return null;
  }
  const seqRaw = view.getInt32(24, true);
  const timeOfDayHours = view.getFloat32(32, true);
  const turbidity = view.getFloat32(36, true);
  const humidity = view.getFloat32(40, true);
  const sunX = view.getFloat32(44, true);
  const sunY = view.getFloat32(48, true);
  const sunZ = view.getFloat32(52, true);
  if (!Number.isFinite(sunX) || !Number.isFinite(sunY) || !Number.isFinite(sunZ)) {
    return null;
  }
  const shardIdStr = readFixedAscii(bytes, 56, SHARD_ID_BYTES);

  const entities: EntityState[] = [];
  let offset = HEADER_BYTES;
  for (let i = 0; i < entityCount; i++) {
    const id = readFixedAscii(bytes, offset + 0, ENTITY_ID_BYTES) || `e-${i}`;
    const ownerId = readFixedAscii(bytes, offset + 12, OWNER_ID_BYTES) || 'remote';
    const kindByte = view.getUint8(offset + 20);
    const kind = BYTE_TO_KIND[kindByte];
    if (!kind) return null;
    const flags = view.getUint8(offset + 21);
    const health = view.getUint16(offset + 22, true) / 100;
    const px = view.getFloat32(offset + 24, true);
    const py = view.getFloat32(offset + 28, true);
    const pz = view.getFloat32(offset + 32, true);
    const vx = view.getFloat32(offset + 36, true);
    const vy = view.getFloat32(offset + 40, true);
    const vz = view.getFloat32(offset + 44, true);
    if (
      !Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz) ||
      !Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)
    ) {
      return null;
    }
    unpackQuatSmallestThreeInto(view.getUint32(offset + 48, true), _qUnpack);

    const afterburner = (flags & 2) !== 0;
    const throttle = view.getFloat32(offset + 64, true);
    const mach = view.getFloat32(offset + 68, true);
    const shockIntensity = view.getFloat32(offset + 80, true);

    entities.push({
      id,
      ownerId,
      kind,
      positionMeters: [px, py, pz],
      velocityMps: [vx, vy, vz],
      orientationQuat: [_qUnpack.x, _qUnpack.y, _qUnpack.z, _qUnpack.w],
      angularVelocityRadPerSec: [
        view.getFloat32(offset + 52, true),
        view.getFloat32(offset + 56, true),
        view.getFloat32(offset + 60, true),
      ],
      throttle,
      health,
      alive: (flags & 1) !== 0,
      vfx: {
        wingtipVortexIntensity: view.getFloat32(offset + 72, true),
        shockDiamondIntensity: shockIntensity,
        shockDiamondFrequency: afterburner ? 2.5 + mach * 1.4 : 0,
        afterburner,
        vaporConeIntensity: view.getFloat32(offset + 76, true),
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
    shardId: shardIdStr.length > 0 ? shardIdStr : null,
    tick,
    simTimeSec,
    fixedDtSec,
    lastProcessedInputSeq: seqRaw >= 0 ? seqRaw : null,
    terrainRevision,
    wfcRevision,
    atmosphere: {
      sunDirection: [sunX, sunY, sunZ],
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
