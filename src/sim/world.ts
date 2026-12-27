import {
  STATE_SNAPSHOT_SCHEMA_VERSION,
  type AtmosphereState,
  type EntityState,
  type SimulationMode,
  type StateSnapshot,
  type Vec3Tuple,
} from '../../shared/StateSnapshot';
import { clamp, vec3Length, vec3NormalizeInto } from '../math/quat';
import {
  FIXED_DT_SEC,
  MAX_ACCUMULATOR_STEPS,
  MAX_FIXED_DT_SEC,
} from './constants';
import {
  createInitialFighter,
  freezeEntityState,
  stepFighter6Dof,
  type MutableEntityState,
  type PilotInput,
} from './flight';

/** Transport-agnostic hook so solo-offline and multiplayer-shard share the exact same sim core. */
export interface SimulationTransport {
  readonly mode: SimulationMode;
  sendInput(input: PilotInput): void;
  pollRemoteSnapshot(): StateSnapshot | null;
}

export interface WorldConfig {
  readonly id: string;
  readonly seed: number;
  readonly mode: SimulationMode;
  readonly shardId: string | null;
  readonly terrainRevision: number;
  readonly wfcRevision: number;
  readonly timeOfDayHours: number;
  readonly humidity: number;
  readonly turbidity: number;
  readonly terrainHeightAt?: ((x: number, z: number) => number) | undefined;
  readonly spawnAiCount?: number | undefined;
}

interface AiAgentSlot {
  readonly entity: MutableEntityState;
  readonly orbitCenterX: number;
  readonly orbitCenterZ: number;
  readonly orbitRadius: number;
  readonly targetAlt: number;
  readonly phase: number;
}

interface MissileSlot {
  readonly entity: MutableEntityState;
  lifeSec: number;
  targetId: string | null;
}

const _sunTmp = { x: 0, y: 0.4, z: -0.9 };
const _fwdTmp = { x: 0, y: 0, z: -1 };

export function computeSunDirection(timeOfDayHours: number): Vec3Tuple {
  const hour = ((timeOfDayHours % 24) + 24) % 24;
  const solarAngle = ((hour - 6) / 12) * Math.PI;
  const elevation = Math.sin(solarAngle);
  const azimuthX = Math.cos(solarAngle);
  const azimuthZ = -0.35;
  vec3NormalizeInto(azimuthX, elevation, azimuthZ, _sunTmp, 0.5, 0.5, -0.7);
  return [_sunTmp.x, _sunTmp.y, _sunTmp.z];
}

export class SimulationWorld {
  public readonly id: string;
  public readonly seed: number;
  public mode: SimulationMode;
  public shardId: string | null;
  public readonly terrainRevision: number;
  public readonly wfcRevision: number;
  public readonly player: MutableEntityState;
  public readonly aiAgents: AiAgentSlot[] = [];
  public readonly missiles: MissileSlot[] = [];
  public score = 0;
  public hits = 0;
  public lockedTargetId: string | null = null;

  private readonly terrainHeightAt: (x: number, z: number) => number;
  private accumulatorSec = 0;
  public tick = 0;
  public simTimeSec = 0;
  private lastProcessedInputSeq: number | null = null;
  private timeOfDayHours: number;
  private readonly humidity: number;
  private readonly turbidity: number;
  private missileSeq = 0;
  private fireCooldownSec = 0;

  constructor(config: WorldConfig) {
    this.id = config.id;
    this.seed = config.seed;
    this.mode = config.mode;
    this.shardId = config.shardId;
    this.terrainRevision = config.terrainRevision;
    this.wfcRevision = config.wfcRevision;
    this.timeOfDayHours = config.timeOfDayHours;
    this.humidity = clamp(config.humidity, 0, 1);
    this.turbidity = clamp(config.turbidity, 1, 10);
    this.terrainHeightAt = config.terrainHeightAt ?? (() => 0);
    this.player = createInitialFighter('player-1', 'local');
    this.player.position = { x: 0, y: 340, z: 120 };
    this.player.velocity = { x: 0, y: 0, z: -260 };

    const aiCount = config.spawnAiCount ?? 0;
    for (let i = 0; i < aiCount; i++) {
      this.spawnAiDrone(`drone-${i + 1}`, i);
    }
  }

  private spawnAiDrone(id: string, index: number): void {
    const angle = (index / 3) * Math.PI * 2 + 0.5;
    const radius = 580 + index * 190;
    const targetAlt = 310 + index * 75;
    const drone = createInitialFighter(id, 'ai');
    drone.kind = 'drone';
    drone.position = {
      x: Math.cos(angle) * radius,
      y: targetAlt,
      z: -680 + Math.sin(angle) * radius,
    };
    drone.velocity = {
      x: -Math.sin(angle) * 250,
      y: 0,
      z: Math.cos(angle) * 250,
    };
    drone.throttle = 0.88;
    this.aiAgents.push({
      entity: drone,
      orbitCenterX: 0,
      orbitCenterZ: -680,
      orbitRadius: radius,
      targetAlt,
      phase: angle,
    });
  }

  public resetPlayer(): void {
    const fresh = createInitialFighter('player-1', 'local');
    this.player.position = { x: 0, y: 340, z: 120 };
    this.player.velocity = { x: 0, y: 0, z: -260 };
    this.player.orientation = fresh.orientation;
    this.player.angularVelocity = fresh.angularVelocity;
    this.player.throttle = fresh.throttle;
    this.player.health = fresh.health;
    this.player.alive = fresh.alive;
    this.player.vfx = fresh.vfx;
    this.missiles.length = 0;
  }

  public fireMissile(): boolean {
    if (this.fireCooldownSec > 0 || this.missiles.length >= 8) return false;
    this.fireCooldownSec = 0.45;
    const m = createInitialFighter(`msl-${++this.missileSeq}`, 'local');
    m.kind = 'missile';
    m.orientation = { ...this.player.orientation };
    const speed = vec3Length(
      this.player.velocity.x,
      this.player.velocity.y,
      this.player.velocity.z,
    ) + 280;
    const q = this.player.orientation;
    const tx = 2 * (q.y * -1 - q.z * 0);
    const ty = 2 * (q.z * 0 - q.x * -1);
    const tz = 2 * (q.x * 0 - q.y * 0);
    _fwdTmp.x = q.w * tx + (q.y * tz - q.z * ty);
    _fwdTmp.y = q.w * ty + (q.z * tx - q.x * tz);
    _fwdTmp.z = -1 + q.w * tz + (q.x * ty - q.y * tx);
    m.position = {
      x: this.player.position.x + _fwdTmp.x * 9,
      y: this.player.position.y + _fwdTmp.y * 9 - 0.8,
      z: this.player.position.z + _fwdTmp.z * 9,
    };
    m.velocity = {
      x: _fwdTmp.x * speed,
      y: _fwdTmp.y * speed,
      z: _fwdTmp.z * speed,
    };
    m.throttle = 1;
    m.vfx.afterburner = true;
    m.vfx.shockDiamondIntensity = 1;
    m.vfx.shockDiamondFrequency = 5.5;
    this.missiles.push({ entity: m, lifeSec: 4.5, targetId: this.lockedTargetId });
    return true;
  }

  public stepFixed(input: PilotInput, dtSec: number = FIXED_DT_SEC): void {
    const clampedDt = clamp(dtSec, 1e-5, MAX_FIXED_DT_SEC);
    this.fireCooldownSec = Math.max(0, this.fireCooldownSec - clampedDt);

    stepFighter6Dof(this.player, input, clampedDt, this.humidity, this.terrainHeightAt);

    // Update AI patrol jets (bank gently around APEX-ALPHA, engage AB intermittently).
    for (let i = 0; i < this.aiAgents.length; i++) {
      const a = this.aiAgents[i];
      if (!a) continue;
      if (!a.entity.alive) {
        a.entity.alive = true;
        a.entity.health = 100;
        const ang = (i / Math.max(1, this.aiAgents.length)) * Math.PI * 2 + this.simTimeSec;
        a.entity.position.x = Math.cos(ang) * a.orbitRadius;
        a.entity.position.y = a.targetAlt;
        a.entity.position.z = a.orbitCenterZ + Math.sin(ang) * a.orbitRadius;
      }
      const dx = a.entity.position.x - a.orbitCenterX;
      const dz = a.entity.position.z - a.orbitCenterZ;
      const dist = Math.sqrt(dx * dx + dz * dz);
      const pitchCmd = clamp((a.targetAlt - a.entity.position.y) * 0.008, -0.5, 0.5);
      const yawCmd = dist > a.orbitRadius * 1.15 ? 0.35 : 0.16;
      const rollCmd = dist > a.orbitRadius * 1.05 ? 0.35 : 0.18;
      stepFighter6Dof(
        a.entity,
        {
          seq: this.tick,
          pitch: pitchCmd,
          roll: rollCmd,
          yaw: yawCmd,
          throttle: 0.9,
          afterburner: i === 0 || Math.sin(this.simTimeSec * 0.4 + i) > 0.25,
        },
        clampedDt,
        this.humidity,
        this.terrainHeightAt,
      );
    }

    // Update active lock-on target (closest live AI drone ahead of nose).
    let bestTarget: string | null = null;
    let bestScore = Infinity;
    for (const a of this.aiAgents) {
      if (!a.entity.alive) continue;
      const rx = a.entity.position.x - this.player.position.x;
      const ry = a.entity.position.y - this.player.position.y;
      const rz = a.entity.position.z - this.player.position.z;
      const d = vec3Length(rx, ry, rz);
      if (d < 2600 && d < bestScore) {
        bestScore = d;
        bestTarget = a.entity.id;
      }
    }
    this.lockedTargetId = bestTarget;

    // Step missiles (simple proportional guidance toward locked AI drone).
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      if (!m) continue;
      m.lifeSec -= clampedDt;
      if (m.lifeSec <= 0) {
        this.missiles.splice(i, 1);
        continue;
      }
      const target = m.targetId
        ? this.aiAgents.find((a) => a.entity.id === m.targetId && a.entity.alive)?.entity
        : undefined;
      if (target) {
        const tx = target.position.x - m.entity.position.x;
        const ty = target.position.y - m.entity.position.y;
        const tz = target.position.z - m.entity.position.z;
        const d = Math.max(vec3Length(tx, ty, tz), 1e-4);
        if (d < 36) {
          target.alive = false;
          target.health = 0;
          this.hits += 1;
          this.score += 250;
          this.missiles.splice(i, 1);
          continue;
        }
        const mSpd = vec3Length(m.entity.velocity.x, m.entity.velocity.y, m.entity.velocity.z);
        const turn = clamp(clampedDt * 4.5, 0, 1);
        m.entity.velocity.x += ((tx / d) * mSpd - m.entity.velocity.x) * turn;
        m.entity.velocity.y += ((ty / d) * mSpd - m.entity.velocity.y) * turn;
        m.entity.velocity.z += ((tz / d) * mSpd - m.entity.velocity.z) * turn;
      }
      m.entity.position.x += m.entity.velocity.x * clampedDt;
      m.entity.position.y += m.entity.velocity.y * clampedDt;
      m.entity.position.z += m.entity.velocity.z * clampedDt;
    }

    this.tick += 1;
    this.simTimeSec += clampedDt;
    this.lastProcessedInputSeq = input.seq;
    this.timeOfDayHours = (this.timeOfDayHours + clampedDt * (24 / 7200)) % 24;
  }

  public advanceFrame(frameDtSec: number, input: PilotInput): number {
    this.accumulatorSec = Math.min(
      this.accumulatorSec + clamp(frameDtSec, 0, MAX_FIXED_DT_SEC * 2),
      FIXED_DT_SEC * MAX_ACCUMULATOR_STEPS,
    );
    let steps = 0;
    while (this.accumulatorSec >= FIXED_DT_SEC && steps < MAX_ACCUMULATOR_STEPS) {
      this.stepFixed(input, FIXED_DT_SEC);
      this.accumulatorSec -= FIXED_DT_SEC;
      steps += 1;
    }
    return steps;
  }

  public advanceTimeOfDay(deltaHours: number): void {
    this.timeOfDayHours = (((this.timeOfDayHours + deltaHours) % 24) + 24) % 24;
  }

  public getAtmosphere(): AtmosphereState {
    return {
      sunDirection: computeSunDirection(this.timeOfDayHours),
      timeOfDayHours: this.timeOfDayHours,
      turbidity: this.turbidity,
      humidity: this.humidity,
    };
  }

  public createSnapshot(extraRemoteEntities?: readonly EntityState[]): StateSnapshot {
    const entities: EntityState[] = [freezeEntityState(this.player)];
    if (extraRemoteEntities && extraRemoteEntities.length > 0) {
      for (const re of extraRemoteEntities) entities.push(re);
    } else {
      for (const a of this.aiAgents) {
        if (a.entity.alive) entities.push(freezeEntityState(a.entity));
      }
    }
    for (const m of this.missiles) {
      entities.push(freezeEntityState(m.entity));
    }

    return {
      schemaVersion: STATE_SNAPSHOT_SCHEMA_VERSION,
      id: `${this.id}:t${this.tick}`,
      seed: this.seed,
      mode: this.mode,
      shardId: this.shardId,
      tick: this.tick,
      simTimeSec: this.simTimeSec,
      fixedDtSec: FIXED_DT_SEC,
      lastProcessedInputSeq: this.lastProcessedInputSeq,
      terrainRevision: this.terrainRevision,
      wfcRevision: this.wfcRevision,
      atmosphere: this.getAtmosphere(),
      entities,
    };
  }
}
