import {
  STATE_SNAPSHOT_SCHEMA_VERSION,
  type AtmosphereState,
  type EntityState,
  type SimulationMode,
  type StateSnapshot,
  type Vec3Tuple,
} from '../../shared/StateSnapshot';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import { clamp, quatRotateVec3Into, vec3Length, vec3NormalizeInto, type MutableVec3 } from '../math/quat';
import { FIXED_DT_SEC, MAX_ACCUMULATOR_STEPS, MAX_FIXED_DT_SEC } from './constants';
import {
  createInitialFighter,
  freezeEntityState,
  stepFighter6Dof,
  type MutableEntityState,
  type PilotInput,
} from './flight';
import type { GroundTarget, SkyGate, TracerBolt, WorldEvent } from './worldEvents';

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
  fireCooldownSec: number;
  respawnTimerSec: number;
}

interface MissileSlot {
  readonly entity: MutableEntityState;
  lifeSec: number;
  targetId: string | null;
  fromPlayer: boolean;
}

const _sunTmp: MutableVec3 = { x: 0, y: 0.4, z: -0.9 };
const _fwdTmp: MutableVec3 = { x: 0, y: 0, z: -1 };
const _rightTmp: MutableVec3 = { x: 1, y: 0, z: 0 };

export function computeSunDirection(timeOfDayHours: number): Vec3Tuple {
  const hour = ((timeOfDayHours % 24) + 24) % 24;
  // Golden-hour alpine canyon alignment: at ~17.2h sun sits low straight down the valley ahead-right!
  const solarAngle = ((hour - 6) / 12) * Math.PI;
  const elevation = Math.max(-0.35, Math.sin(solarAngle) * 0.92);
  const azimuthX = 0.26 - Math.cos(solarAngle) * 0.35;
  const azimuthZ = -0.92;
  vec3NormalizeInto(azimuthX, elevation, azimuthZ, _sunTmp, 0.25, 0.22, -0.94);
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
  public readonly tracers: TracerBolt[] = [];
  public readonly gates: SkyGate[] = [];
  public readonly groundTargets: GroundTarget[] = [];
  public readonly pendingEvents: WorldEvent[] = [];

  public score = 0;
  public hits = 0;
  public wave = 1;
  public combo = 1;
  public comboTimerSec = 0;
  public ammoMissiles = 8;
  public ammoFlares = 12;
  public lockedTargetId: string | null = null;
  public lockStrength = 0;
  public screenShake = 0;
  public hitMarkerTimerSec = 0;
  public pullUpWarning = false;
  public incomingWarning = false;
  public gatesClearedCount = 0;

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
  private cannonCooldownSec = 0;
  private cannonBarrelToggle = 0;
  private flareCooldownSec = 0;
  private flareActiveSec = 0;
  private wasSupersonic = false;
  private boostTimerSec = 0;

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
    this.player.position = { x: 0, y: 310, z: 620 };
    this.player.velocity = { x: 0, y: 0, z: -285 };

    const aiCount = config.spawnAiCount ?? 0;
    for (let i = 0; i < aiCount; i++) {
      this.spawnAiDrone(`drone-${i + 1}`, i);
    }

    if (aiCount > 0) {
      this.buildSkyGateCourse();
    }
  }

  public syncGroundTargetsFromManifest(manifest: WfcSeedManifest): void {
    this.groundTargets.length = 0;
    let idx = 0;
    for (const m of manifest.modules) {
      if (m.category === 'fuel' || m.category === 'radar') {
        const y = this.terrainHeightAt(m.worldPositionMeters[0], m.worldPositionMeters[2]);
        this.groundTargets.push({
          id: `gnd-${++idx}`,
          kind: m.category === 'fuel' ? 'fuel' : 'radar',
          position: [m.worldPositionMeters[0], y + 6, m.worldPositionMeters[2]],
          health: 100,
          alive: true,
          smokeTimer: 0,
        });
      }
    }
    // Always guarantee at least 2 interactive radar/fuel targets near the airbase flank.
    if (this.groundTargets.length === 0) {
      const bx = manifest.worldOriginMeters[0];
      const bz = manifest.worldOriginMeters[2];
      const y1 = this.terrainHeightAt(bx + 110, bz - 40);
      const y2 = this.terrainHeightAt(bx - 120, bz + 50);
      this.groundTargets.push(
        { id: 'gnd-1', kind: 'fuel', position: [bx + 110, y1 + 6, bz - 40], health: 100, alive: true, smokeTimer: 0 },
        { id: 'gnd-2', kind: 'radar', position: [bx - 120, y2 + 6, bz + 50], health: 100, alive: true, smokeTimer: 0 },
      );
    }
  }

  private buildSkyGateCourse(): void {
    this.gates.length = 0;
    const pts: readonly [number, number, number, number][] = [
      [0, 230, -340, 0],
      [0, 210, -760, 0],
      [340, 260, -1120, -0.7],
      [620, 320, -720, -1.6],
      [280, 360, -240, -2.5],
      [-260, 300, -480, 1.4],
    ];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p) continue;
      const gnd = this.terrainHeightAt(p[0], p[2]);
      this.gates.push({
        id: `gate-${i + 1}`,
        position: [p[0], Math.max(p[1], gnd + 95), p[2]],
        radiusMeters: 46,
        yawRad: p[3],
        cleared: false,
        order: i,
      });
    }
  }

  private spawnAiDrone(id: string, index: number): void {
    // Cinematic echelon formation flying down the golden sunlit alpine canyon right ahead of the player!
    const offsets: readonly [number, number, number, number][] = [
      [115, 345, 290, 0.90],
      [-155, 385, -140, 0.85],
      [285, 420, -490, 0.92],
    ];
    const preset = offsets[index] ?? [180 * (index + 1), 360, -250 * index, 0.88];
    const drone = createInitialFighter(id, 'ai');
    drone.kind = 'drone';
    drone.position = { x: preset[0], y: preset[1], z: preset[2] };
    drone.velocity = { x: 0, y: 0, z: -265 };
    drone.throttle = preset[3];
    this.aiAgents.push({
      entity: drone,
      orbitCenterX: 0,
      orbitCenterZ: -500,
      orbitRadius: 720 + index * 180,
      targetAlt: preset[1],
      phase: index * 1.4,
      fireCooldownSec: 5.5 + index * 2.0,
      respawnTimerSec: 0,
    });
  }

  public drainEvents(): WorldEvent[] {
    if (this.pendingEvents.length === 0) return [];
    const copy = this.pendingEvents.slice();
    this.pendingEvents.length = 0;
    return copy;
  }

  public resetPlayer(): void {
    const fresh = createInitialFighter('player-1', 'local');
    this.player.position = { x: 0, y: 310, z: 620 };
    this.player.velocity = { x: 0, y: 0, z: -285 };
    this.player.orientation = fresh.orientation;
    this.player.angularVelocity = fresh.angularVelocity;
    this.player.throttle = 0.78;
    this.player.health = 100;
    this.player.alive = true;
    this.player.vfx = fresh.vfx;
    this.missiles.length = 0;
    this.tracers.length = 0;
    this.ammoMissiles = 8;
    this.ammoFlares = 12;
    this.screenShake = 0;
    this.incomingWarning = false;
    this.pullUpWarning = false;
  }

  public fireCannon(): boolean {
    if (this.cannonCooldownSec > 0 || !this.player.alive) return false;
    this.cannonCooldownSec = 0.085;
    quatRotateVec3Into(this.player.orientation, 0, 0, -1, _fwdTmp);
    quatRotateVec3Into(this.player.orientation, 1, 0, 0, _rightTmp);
    const side = this.cannonBarrelToggle % 2 === 0 ? -1.4 : 1.4;
    this.cannonBarrelToggle += 1;

    const muzzleSpeed = 920;
    const x = this.player.position.x + _rightTmp.x * side + _fwdTmp.x * 8;
    const y = this.player.position.y + _rightTmp.y * side + _fwdTmp.y * 8;
    const z = this.player.position.z + _rightTmp.z * side + _fwdTmp.z * 8;

    if (this.tracers.length > 64) this.tracers.shift();
    this.tracers.push({
      x,
      y,
      z,
      vx: this.player.velocity.x + _fwdTmp.x * muzzleSpeed,
      vy: this.player.velocity.y + _fwdTmp.y * muzzleSpeed,
      vz: this.player.velocity.z + _fwdTmp.z * muzzleSpeed,
      lifeSec: 2.2,
      fromPlayer: true,
    });
    this.screenShake = Math.min(1, this.screenShake + 0.06);
    this.pendingEvents.push({ kind: 'cannon-shot', position: [x, y, z], intensity: 0.45 });
    return true;
  }

  public deployFlares(): boolean {
    if (this.flareCooldownSec > 0 || this.ammoFlares <= 0 || !this.player.alive) return false;
    this.flareCooldownSec = 0.7;
    this.flareActiveSec = 2.5;
    this.ammoFlares -= 1;
    this.pendingEvents.push({
      kind: 'flare-pop',
      position: [this.player.position.x, this.player.position.y, this.player.position.z],
      intensity: 1,
    });
    return true;
  }

  public fireMissile(): boolean {
    if (this.fireCooldownSec > 0 || this.missiles.length >= 8 || !this.player.alive) return false;
    if (this.ammoMissiles <= 0) {
      // Auto-reload slowly after a pause so arcade dogfighting stays lively.
      this.ammoMissiles = 8;
    }
    this.fireCooldownSec = 0.4;
    this.ammoMissiles -= 1;
    const m = createInitialFighter(`msl-${++this.missileSeq}`, 'local');
    m.kind = 'missile';
    m.orientation = { ...this.player.orientation };
    quatRotateVec3Into(this.player.orientation, 0, 0, -1, _fwdTmp);
    const speed = vec3Length(this.player.velocity.x, this.player.velocity.y, this.player.velocity.z) + 340;
    m.position = {
      x: this.player.position.x + _fwdTmp.x * 9.5,
      y: this.player.position.y + _fwdTmp.y * 9.5 - 0.8,
      z: this.player.position.z + _fwdTmp.z * 9.5,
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
    this.missiles.push({ entity: m, lifeSec: 5.5, targetId: this.lockedTargetId, fromPlayer: true });
    this.screenShake = Math.min(1, this.screenShake + 0.18);
    this.pendingEvents.push({
      kind: 'missile-launch',
      position: [m.position.x, m.position.y, m.position.z],
      intensity: 0.9,
    });
    return true;
  }

  public stepFixed(input: PilotInput, dtSec: number = FIXED_DT_SEC): void {
    const clampedDt = clamp(dtSec, 1e-5, MAX_FIXED_DT_SEC);
    this.fireCooldownSec = Math.max(0, this.fireCooldownSec - clampedDt);
    this.cannonCooldownSec = Math.max(0, this.cannonCooldownSec - clampedDt);
    this.flareCooldownSec = Math.max(0, this.flareCooldownSec - clampedDt);
    this.flareActiveSec = Math.max(0, this.flareActiveSec - clampedDt);
    this.hitMarkerTimerSec = Math.max(0, this.hitMarkerTimerSec - clampedDt);
    this.comboTimerSec = Math.max(0, this.comboTimerSec - clampedDt);
    if (this.comboTimerSec <= 0) this.combo = 1;
    this.screenShake = Math.max(0, this.screenShake - clampedDt * 2.4);

    if (this.boostTimerSec > 0) {
      this.boostTimerSec -= clampedDt;
      quatRotateVec3Into(this.player.orientation, 0, 0, -1, _fwdTmp);
      this.player.velocity.x += _fwdTmp.x * 38 * clampedDt;
      this.player.velocity.y += _fwdTmp.y * 38 * clampedDt;
      this.player.velocity.z += _fwdTmp.z * 38 * clampedDt;
    }

    stepFighter6Dof(this.player, input, clampedDt, this.humidity, this.terrainHeightAt);

    // Sonic boom trigger when crossing Mach 1.0 upward!
    const isSupersonic = this.player.vfx.mach >= 1.0;
    if (isSupersonic && !this.wasSupersonic) {
      this.screenShake = Math.min(1, this.screenShake + 0.45);
      this.pendingEvents.push({
        kind: 'sonic-boom',
        position: [this.player.position.x, this.player.position.y, this.player.position.z],
        intensity: 1,
      });
    }
    this.wasSupersonic = isSupersonic;

    // Ground proximity warning ("PULL UP").
    const groundClear = this.player.position.y - this.terrainHeightAt(this.player.position.x, this.player.position.z);
    this.pullUpWarning = groundClear < 72 && this.player.velocity.y < -15;

    // Update sky checkpoint gates.
    for (const g of this.gates) {
      if (g.cleared) continue;
      const dx = this.player.position.x - g.position[0];
      const dy = this.player.position.y - g.position[1];
      const dz = this.player.position.z - g.position[2];
      if (dx * dx + dy * dy + dz * dz <= g.radiusMeters * g.radiusMeters) {
        g.cleared = true;
        this.gatesClearedCount += 1;
        this.combo = Math.min(8, this.combo + 1);
        this.comboTimerSec = 9;
        this.score += 150 * this.combo;
        this.boostTimerSec = 1.6;
        this.ammoMissiles = Math.min(8, this.ammoMissiles + 2);
        this.pendingEvents.push({ kind: 'gate-pass', position: g.position, intensity: 1 });
      }
    }
    if (this.gates.length > 0 && this.gates.every((g) => g.cleared)) {
      this.wave += 1;
      for (const g of this.gates) g.cleared = false;
    }

    // Update AI bandits (active flight + intermittent fire against player).
    for (let i = 0; i < this.aiAgents.length; i++) {
      const a = this.aiAgents[i];
      if (!a) continue;
      if (!a.entity.alive) {
        a.respawnTimerSec -= clampedDt;
        if (a.respawnTimerSec <= 0) {
          a.entity.alive = true;
          a.entity.health = 100;
          const ang = (i / Math.max(1, this.aiAgents.length)) * Math.PI * 2 + this.simTimeSec;
          a.entity.position.x = Math.cos(ang) * a.orbitRadius;
          a.entity.position.y = a.targetAlt;
          a.entity.position.z = a.orbitCenterZ + Math.sin(ang) * a.orbitRadius;
        }
        continue;
      }
      const dx = a.entity.position.x - a.orbitCenterX;
      const dz = a.entity.position.z - a.orbitCenterZ;
      const dist = Math.sqrt(dx * dx + dz * dz);
      const pitchCmd = clamp((a.targetAlt - a.entity.position.y) * 0.01 + Math.sin(this.simTimeSec * 0.6 + i) * 0.14, -0.5, 0.5);
      const yawCmd = dist > a.orbitRadius * 1.15 ? 0.35 : 0.18;
      const rollCmd = dist > a.orbitRadius * 1.05 ? 0.42 : 0.24;
      stepFighter6Dof(
        a.entity,
        {
          seq: this.tick,
          pitch: pitchCmd,
          roll: rollCmd,
          yaw: yawCmd,
          throttle: 0.9,
          afterburner: i === 0 || Math.sin(this.simTimeSec * 0.45 + i) > 0.2,
        },
        clampedDt,
        this.humidity,
        this.terrainHeightAt,
      );

      // Enemy fires warning tracer/missile if player is close enough.
      a.fireCooldownSec -= clampedDt;
      const px = this.player.position.x - a.entity.position.x;
      const py = this.player.position.y - a.entity.position.y;
      const pz = this.player.position.z - a.entity.position.z;
      const pDist = vec3Length(px, py, pz);
      if (a.fireCooldownSec <= 0 && pDist < 1200 && pDist > 180) {
        a.fireCooldownSec = 6.5 + (i % 2) * 2.5;
        const speed = 420;
        const inv = 1 / Math.max(pDist, 1);
        const m = createInitialFighter(`emsl-${++this.missileSeq}`, a.entity.id);
        m.kind = 'missile';
        m.position = { x: a.entity.position.x, y: a.entity.position.y, z: a.entity.position.z };
        m.velocity = { x: px * inv * speed, y: py * inv * speed, z: pz * inv * speed };
        m.vfx.afterburner = true;
        m.vfx.shockDiamondIntensity = 1;
        m.vfx.shockDiamondFrequency = 5;
        this.missiles.push({ entity: m, lifeSec: 3.4, targetId: 'player-1', fromPlayer: false });
        this.pendingEvents.push({
          kind: 'warning-missile',
          position: [this.player.position.x, this.player.position.y, this.player.position.z],
          intensity: 0.9,
        });
      }
    }

    // Active lock-on across both live AI drones and ground fuel/radar targets.
    let bestTarget: string | null = null;
    let bestDist = Infinity;
    quatRotateVec3Into(this.player.orientation, 0, 0, -1, _fwdTmp);
    const checkLockCandidate = (id: string, pos: Vec3Tuple, maxRange: number) => {
      const rx = pos[0] - this.player.position.x;
      const ry = pos[1] - this.player.position.y;
      const rz = pos[2] - this.player.position.z;
      const d = vec3Length(rx, ry, rz);
      if (d > maxRange || d < 20) return;
      const dot = (rx * _fwdTmp.x + ry * _fwdTmp.y + rz * _fwdTmp.z) / d;
      if (dot > 0.52 && d < bestDist) {
        bestDist = d;
        bestTarget = id;
      }
    };
    for (const a of this.aiAgents) {
      if (a.entity.alive) {
        checkLockCandidate(a.entity.id, [a.entity.position.x, a.entity.position.y, a.entity.position.z], 2600);
      }
    }
    for (const gt of this.groundTargets) {
      if (gt.alive) checkLockCandidate(gt.id, gt.position, 2400);
    }
    if (bestTarget === this.lockedTargetId && bestTarget !== null) {
      this.lockStrength = Math.min(1, this.lockStrength + clampedDt * 1.4);
    } else {
      this.lockedTargetId = bestTarget;
      this.lockStrength = bestTarget ? 0.25 : 0;
    }

    // Step cannon tracer bolts and check hits.
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const b = this.tracers[i];
      if (!b) continue;
      b.lifeSec -= clampedDt;
      b.x += b.vx * clampedDt;
      b.y += b.vy * clampedDt;
      b.z += b.vz * clampedDt;
      if (b.lifeSec <= 0 || b.y < this.terrainHeightAt(b.x, b.z)) {
        this.tracers.splice(i, 1);
        continue;
      }
      if (!b.fromPlayer) continue;
      let hit = false;
      for (const a of this.aiAgents) {
        if (!a.entity.alive) continue;
        const d = vec3Length(b.x - a.entity.position.x, b.y - a.entity.position.y, b.z - a.entity.position.z);
        if (d < 28) {
          a.entity.health -= 34;
          this.hitMarkerTimerSec = 0.22;
          this.pendingEvents.push({ kind: 'hit', position: [b.x, b.y, b.z], intensity: 0.7 });
          if (a.entity.health <= 0) {
            this.destroyAiAgent(a);
          }
          hit = true;
          break;
        }
      }
      if (!hit) {
        for (const gt of this.groundTargets) {
          if (!gt.alive) continue;
          const d = vec3Length(b.x - gt.position[0], b.y - gt.position[1], b.z - gt.position[2]);
          if (d < 34) {
            gt.health -= 40;
            this.hitMarkerTimerSec = 0.22;
            if (gt.health <= 0) {
              gt.alive = false;
              this.hits += 1;
              this.combo = Math.min(8, this.combo + 1);
              this.comboTimerSec = 9;
              this.score += 300 * this.combo;
              this.screenShake = Math.min(1, this.screenShake + 0.35);
              this.pendingEvents.push({ kind: 'explosion', position: gt.position, intensity: 1.4 });
            }
            hit = true;
            break;
          }
        }
      }
      if (hit) this.tracers.splice(i, 1);
    }

    // Step missiles (player guided + enemy incoming with flare distraction!).
    this.incomingWarning = false;
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      if (!m) continue;
      m.lifeSec -= clampedDt;
      if (m.lifeSec <= 0) {
        this.missiles.splice(i, 1);
        continue;
      }

      if (!m.fromPlayer) {
        if (this.flareActiveSec > 0) {
          // Flares break enemy missile lock cleanly!
          m.targetId = null;
        } else {
          this.incomingWarning = true;
        }
      }

      let tPos: Vec3Tuple | null = null;
      let hitAi: AiAgentSlot | null = null;
      let hitGnd: GroundTarget | null = null;
      if (m.targetId === 'player-1') {
        tPos = [this.player.position.x, this.player.position.y, this.player.position.z];
      } else if (m.targetId) {
        const ai = this.aiAgents.find((a) => a.entity.id === m.targetId && a.entity.alive);
        if (ai) {
          tPos = [ai.entity.position.x, ai.entity.position.y, ai.entity.position.z];
          hitAi = ai;
        } else {
          const gt = this.groundTargets.find((g) => g.id === m.targetId && g.alive);
          if (gt) {
            tPos = gt.position;
            hitGnd = gt;
          }
        }
      }

      if (tPos) {
        const tx = tPos[0] - m.entity.position.x;
        const ty = tPos[1] - m.entity.position.y;
        const tz = tPos[2] - m.entity.position.z;
        const d = Math.max(vec3Length(tx, ty, tz), 1e-4);
        if (d < 38) {
          if (hitAi) {
            this.destroyAiAgent(hitAi);
          } else if (hitGnd) {
            hitGnd.alive = false;
            hitGnd.health = 0;
            this.hits += 1;
            this.score += 350 * this.combo;
            this.screenShake = Math.min(1, this.screenShake + 0.45);
            this.pendingEvents.push({ kind: 'explosion', position: hitGnd.position, intensity: 1.5 });
          } else if (m.targetId === 'player-1') {
            this.player.health = Math.max(10, this.player.health - 22);
            this.screenShake = Math.min(1, this.screenShake + 0.7);
            this.pendingEvents.push({
              kind: 'explosion',
              position: [this.player.position.x, this.player.position.y, this.player.position.z],
              intensity: 1,
            });
          }
          this.missiles.splice(i, 1);
          continue;
        }
        const mSpd = vec3Length(m.entity.velocity.x, m.entity.velocity.y, m.entity.velocity.z);
        const turn = clamp(clampedDt * (m.fromPlayer ? 5.2 : 2.1), 0, 1);
        m.entity.velocity.x += ((tx / d) * mSpd - m.entity.velocity.x) * turn;
        m.entity.velocity.y += ((ty / d) * mSpd - m.entity.velocity.y) * turn;
        m.entity.velocity.z += ((tz / d) * mSpd - m.entity.velocity.z) * turn;
      }

      m.entity.position.x += m.entity.velocity.x * clampedDt;
      m.entity.position.y += m.entity.velocity.y * clampedDt;
      m.entity.position.z += m.entity.velocity.z * clampedDt;
      if (m.entity.position.y < this.terrainHeightAt(m.entity.position.x, m.entity.position.z)) {
        this.pendingEvents.push({
          kind: 'explosion',
          position: [m.entity.position.x, m.entity.position.y + 4, m.entity.position.z],
          intensity: 0.9,
        });
        this.missiles.splice(i, 1);
      }
    }

    this.tick += 1;
    this.simTimeSec += clampedDt;
    this.lastProcessedInputSeq = input.seq;
    this.timeOfDayHours = (this.timeOfDayHours + clampedDt * (24 / 7200)) % 24;
  }

  private destroyAiAgent(a: AiAgentSlot): void {
    a.entity.alive = false;
    a.entity.health = 0;
    a.respawnTimerSec = 5.0;
    this.hits += 1;
    this.combo = Math.min(8, this.combo + 1);
    this.comboTimerSec = 9;
    this.score += 250 * this.combo;
    this.hitMarkerTimerSec = 0.35;
    this.screenShake = Math.min(1, this.screenShake + 0.35);
    this.pendingEvents.push({
      kind: 'explosion',
      position: [a.entity.position.x, a.entity.position.y, a.entity.position.z],
      intensity: 1.35,
    });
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
