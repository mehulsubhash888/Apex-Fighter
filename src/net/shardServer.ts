import {
  STATE_SNAPSHOT_SCHEMA_VERSION,
  type StateSnapshot,
  type Vec3Tuple,
} from '../../shared/StateSnapshot';
import { FIXED_DT_SEC } from '../sim/constants';
import {
  createInitialFighter,
  freezeEntityState,
  stepFighter6Dof,
  type MutableEntityState,
  type PilotInput,
} from '../sim/flight';
import { computeSunDirection } from '../sim/world';

export const SHARD_CELL_XZ_METERS = 2048;
export const SHARD_CELL_Y_METERS = 2000;
export const DEFAULT_AOI_RADIUS_METERS = 3500;

export function computeShardId(pos: Vec3Tuple): string {
  const cx = Math.floor(pos[0] / SHARD_CELL_XZ_METERS);
  const cy = Math.max(0, Math.floor(pos[1] / SHARD_CELL_Y_METERS));
  const cz = Math.floor(pos[2] / SHARD_CELL_XZ_METERS);
  return `s_${cx}_${cy}_${cz}`;
}

interface ShardClientSlot {
  readonly id: string;
  readonly entity: MutableEntityState;
  currentShardId: string;
  lastProcessedInputSeq: number;
  latestInput: PilotInput;
}

export interface ShardServerOptions {
  readonly seed: number;
  readonly terrainRevision: number;
  readonly wfcRevision: number;
  readonly aoiRadiusMeters?: number | undefined;
  readonly timeOfDayHours?: number | undefined;
  readonly humidity?: number | undefined;
  readonly turbidity?: number | undefined;
  readonly terrainHeightAt?: ((x: number, z: number) => number) | undefined;
}

/**
 * Authoritative spatial shard simulation server sharing the exact same fixed-dt 6-DOF
 * core as solo-offline play. Supports region/altitude sharding, seamless handoffs,
 * and distance-based interest management (AOI filtering).
 */
export class SpatialShardServer {
  public readonly seed: number;
  public readonly terrainRevision: number;
  public readonly wfcRevision: number;
  public readonly aoiRadiusMeters: number;
  public tick = 0;
  public simTimeSec = 0;
  public handoffCount = 0;

  private readonly clients = new Map<string, ShardClientSlot>();
  private readonly terrainHeightAt: (x: number, z: number) => number;
  private readonly humidity: number;
  private readonly turbidity: number;
  private timeOfDayHours: number;

  constructor(options: ShardServerOptions) {
    this.seed = options.seed;
    this.terrainRevision = options.terrainRevision;
    this.wfcRevision = options.wfcRevision;
    this.aoiRadiusMeters = options.aoiRadiusMeters ?? DEFAULT_AOI_RADIUS_METERS;
    this.timeOfDayHours = options.timeOfDayHours ?? 16.5;
    this.humidity = options.humidity ?? 0.72;
    this.turbidity = options.turbidity ?? 2.8;
    this.terrainHeightAt = options.terrainHeightAt ?? (() => 0);
  }

  public addClient(
    clientId: string,
    ownerId: string,
    spawnPos?: Vec3Tuple,
    kind: MutableEntityState['kind'] = 'jet',
  ): MutableEntityState {
    const entity = createInitialFighter(clientId, ownerId);
    entity.kind = kind;
    if (spawnPos) {
      entity.position.x = spawnPos[0];
      entity.position.y = spawnPos[1];
      entity.position.z = spawnPos[2];
    }
    const slot: ShardClientSlot = {
      id: clientId,
      entity,
      currentShardId: computeShardId([entity.position.x, entity.position.y, entity.position.z]),
      lastProcessedInputSeq: 0,
      latestInput: { seq: 0, pitch: 0, roll: 0, yaw: 0, throttle: 0.72, afterburner: false },
    };
    this.clients.set(clientId, slot);
    return entity;
  }

  public getClientShard(clientId: string): string | null {
    return this.clients.get(clientId)?.currentShardId ?? null;
  }

  public queueInput(clientId: string, input: PilotInput): void {
    const slot = this.clients.get(clientId);
    if (!slot) return;
    if (input.seq > slot.lastProcessedInputSeq) {
      slot.latestInput = input;
    }
  }

  public stepFixed(dtSec: number = FIXED_DT_SEC): void {
    for (const slot of this.clients.values()) {
      stepFighter6Dof(
        slot.entity,
        slot.latestInput,
        dtSec,
        this.humidity,
        this.terrainHeightAt,
      );
      if (slot.latestInput.seq > slot.lastProcessedInputSeq) {
        slot.lastProcessedInputSeq = slot.latestInput.seq;
      }
      const nextShard = computeShardId([
        slot.entity.position.x,
        slot.entity.position.y,
        slot.entity.position.z,
      ]);
      if (nextShard !== slot.currentShardId) {
        slot.currentShardId = nextShard;
        this.handoffCount += 1;
      }
    }
    this.tick += 1;
    this.simTimeSec += dtSec;
    this.timeOfDayHours = (this.timeOfDayHours + dtSec * (24 / 7200)) % 24;
  }

  /** Lists active shard cell IDs and entity populations for HUD/diagnostics. */
  public getShardCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const slot of this.clients.values()) {
      counts[slot.currentShardId] = (counts[slot.currentShardId] ?? 0) + 1;
    }
    return counts;
  }

  /** Builds an interest-managed snapshot containing only entities within AOI radius of recipient. */
  public buildSnapshotForClient(recipientId: string): StateSnapshot | null {
    const recipient = this.clients.get(recipientId);
    if (!recipient) return null;
    const rx = recipient.entity.position.x;
    const ry = recipient.entity.position.y;
    const rz = recipient.entity.position.z;
    const aoiSq = this.aoiRadiusMeters * this.aoiRadiusMeters;

    const entities = [];
    for (const slot of this.clients.values()) {
      const dx = slot.entity.position.x - rx;
      const dy = slot.entity.position.y - ry;
      const dz = slot.entity.position.z - rz;
      if (slot.id === recipientId || dx * dx + dy * dy + dz * dz <= aoiSq) {
        entities.push(freezeEntityState(slot.entity));
      }
    }

    return {
      schemaVersion: STATE_SNAPSHOT_SCHEMA_VERSION,
      id: `${recipient.currentShardId}:t${this.tick}`,
      seed: this.seed,
      mode: 'multiplayer-shard',
      shardId: recipient.currentShardId,
      tick: this.tick,
      simTimeSec: this.simTimeSec,
      fixedDtSec: FIXED_DT_SEC,
      lastProcessedInputSeq: recipient.lastProcessedInputSeq,
      terrainRevision: this.terrainRevision,
      wfcRevision: this.wfcRevision,
      atmosphere: {
        sunDirection: computeSunDirection(this.timeOfDayHours),
        timeOfDayHours: this.timeOfDayHours,
        turbidity: this.turbidity,
        humidity: this.humidity,
      },
      entities,
    };
  }
}
