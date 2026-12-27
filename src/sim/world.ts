import {
  STATE_SNAPSHOT_SCHEMA_VERSION,
  type AtmosphereState,
  type SimulationMode,
  type StateSnapshot,
  type Vec3Tuple,
} from '../../shared/StateSnapshot';
import { clamp, vec3NormalizeInto } from '../math/quat';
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
}

const _sunTmp = { x: 0, y: 0.4, z: -0.9 };

export function computeSunDirection(timeOfDayHours: number): Vec3Tuple {
  const hour = ((timeOfDayHours % 24) + 24) % 24;
  // 06:00 sunrise (+X), 12:00 high sun (slightly -Z), 18:00 sunset (-X).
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
  public readonly mode: SimulationMode;
  public readonly shardId: string | null;
  public readonly terrainRevision: number;
  public readonly wfcRevision: number;
  public readonly player: MutableEntityState;
  private readonly terrainHeightAt: (x: number, z: number) => number;
  private accumulatorSec = 0;
  private tick = 0;
  private simTimeSec = 0;
  private lastProcessedInputSeq: number | null = null;
  private timeOfDayHours: number;
  private readonly humidity: number;
  private readonly turbidity: number;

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
  }

  public resetPlayer(): void {
    const fresh = createInitialFighter('player-1', 'local');
    this.player.position = fresh.position;
    this.player.velocity = fresh.velocity;
    this.player.orientation = fresh.orientation;
    this.player.angularVelocity = fresh.angularVelocity;
    this.player.throttle = fresh.throttle;
    this.player.health = fresh.health;
    this.player.alive = fresh.alive;
    this.player.vfx = fresh.vfx;
  }

  public stepFixed(input: PilotInput, dtSec: number = FIXED_DT_SEC): void {
    const clampedDt = clamp(dtSec, 1e-5, MAX_FIXED_DT_SEC);
    stepFighter6Dof(
      this.player,
      input,
      clampedDt,
      this.humidity,
      this.terrainHeightAt,
    );
    this.tick += 1;
    this.simTimeSec += clampedDt;
    this.lastProcessedInputSeq = input.seq;
    // Slow diurnal cycle (1 full day per 2 hours).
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

  public createSnapshot(): StateSnapshot {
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
      entities: [freezeEntityState(this.player)],
    };
  }
}
