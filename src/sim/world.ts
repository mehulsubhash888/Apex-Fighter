import type { CareerLevelSpec } from '../../shared/CareerContracts';
import type { ScoreEvent } from '../../shared/MetaContracts';
import {
  STATE_SNAPSHOT_SCHEMA_VERSION,
  type AtmosphereState,
  type EntityState,
  type SimulationMode,
  type StateSnapshot,
  type Vec3Tuple,
} from '../../shared/StateSnapshot';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import { clamp, quatRotateVec3Into, quatSlerpInto, vec3Length, vec3NormalizeInto, type MutableQuat, type MutableVec3 } from '../math/quat';
import { FIXED_DT_SEC, MAX_ACCUMULATOR_STEPS, MAX_FIXED_DT_SEC } from './constants';
import {
  createInitialFighter,
  freezeEntityState,
  stepFighter6Dof,
  type MutableEntityState,
  type PilotInput,
} from './flight';
import {
  HomeShowcaseController,
  type HomeShowcaseDebugState,
  type ShowcaseCameraDirective,
} from './homeShowcase';
import {
  AIRCRAFT_CLASSES,
  type ActiveWarning,
  type ControlScheme,
  type CrashReason,
  type FlightAssistMode,
  type GroundTarget,
  type HangarProgress,
  type MissionId,
  type SkyGate,
  type SortieId,
  type TracerBolt,
  type WorldEvent,
} from './worldEvents';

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
  readonly sortie?: SortieId | undefined;
  readonly missionId?: MissionId | undefined;
  readonly terrainRevision: number;
  readonly wfcRevision: number;
  readonly timeOfDayHours: number;
  readonly humidity: number;
  readonly turbidity: number;
  readonly terrainHeightAt?: ((x: number, z: number) => number) | undefined;
  readonly waterLevelMeters?: number | null | undefined;
  readonly spawnAiCount?: number | undefined;
  readonly careerLevel?: CareerLevelSpec | undefined;
}

interface AiAgentSlot {
  readonly entity: MutableEntityState;
  readonly prevPos: MutableVec3;
  readonly prevQuat: MutableQuat;
  readonly prevVel: MutableVec3;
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
  readonly prevPos: MutableVec3;
  readonly prevQuat: MutableQuat;
  readonly prevVel: MutableVec3;
  lifeSec: number;
  targetId: string | null;
  fromPlayer: boolean;
  readonly isAgm: boolean;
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

export const WATER_SINK_DURATION_SEC = 7.0 / 3.0; // ~2.33 s (3x speed / +200% faster)
export const WATER_SINK_PUFF_INTERVAL_SEC = 0.28 / 3.0;

export interface DepartureSurfaceSpec {
  readonly kind: 'runway' | 'carrier';
  readonly centerX: number;
  readonly centerZ: number;
  readonly startX: number;
  readonly startZ: number;
  readonly deckY: number;
  readonly lengthMeters: number;
  readonly widthMeters: number;
}

export interface StructureObstacle {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly topY: number;
}

export class SimulationWorld {
  public readonly id: string;
  public readonly seed: number;
  public readonly sortie: SortieId;
  public readonly missionId: MissionId;
  public readonly careerLevel: CareerLevelSpec | null;
  public readonly waterLevelMeters: number | null;
  public departureActive = false;
  public departureLiftoff = false;
  /** Safe continuous Home showcase director — never stalls, takes damage, scores, or crashes. */
  public showcaseMode = false;
  public showcaseReducedMotion = false;
  private showcaseTimeSec = 0;
  private homeShowcase: HomeShowcaseController | null = null;
  private lastShowcaseCamera: ShowcaseCameraDirective | null = null;
  public departureSpeedMps = 0;
  public departureSurface: DepartureSurfaceSpec | null = null;
  public departureTimerSec = 0;
  public readonly departureDurationSec = 11.5;
  private readonly structureObstacles: StructureObstacle[] = [];
  private readonly sinkPuffTimers = new Map<string, number>();
  public bossHealth = 0;
  public bossMaxHealth = 0;
  public bossPhaseIndex = 1;
  public bossBannerTimerSec = 0;
  public bossBannerText = '';
  public checkpointBannerTimerSec = 0;
  public checkpointBannerText = '';
  public timeRemainingSec: number | null = null;
  public enduranceElapsedSec = 0;
  public careerKillsCount = 0;
  public mode: SimulationMode;
  public shardId: string | null;
  public controlScheme: ControlScheme = 'arcade';
  public flightAssist: FlightAssistMode = 'auto-level';
  public readonly terrainRevision: number;
  public readonly wfcRevision: number;
  public readonly player: MutableEntityState;
  public readonly aiAgents: AiAgentSlot[] = [];
  public readonly missiles: MissileSlot[] = [];
  public readonly tracers: TracerBolt[] = [];
  public readonly gates: SkyGate[] = [];
  public readonly groundTargets: GroundTarget[] = [];
  public readonly pendingEvents: WorldEvent[] = [];
  public readonly pendingScoreEvents: ScoreEvent[] = [];
  public activeWarnings: ActiveWarning[] = [];
  public shotsFiredCount = 0;
  public shotsHitCount = 0;

  public score = 0;
  public creditsEarned = 0;
  public hits = 0;
  public wave = 1;
  public combo = 1;
  public comboTimerSec = 0;
  public ammoMissiles = 4;
  public maxAmmoMissiles = 4;
  public ammoAgm = 2;
  public maxAmmoAgm = 2;
  public ammoCannon = 120;
  public maxAmmoCannon = 120;
  public ammoFlares = 2;
  public maxAmmoFlares = 2;
  public aimReloadRatio = 1;
  public agmReloadRatio = 1;
  public cannonReloadRatio = 1;
  public flareReloadRatio = 1;
  public lockedTargetId: string | null = null;
  public lockStrength = 0;
  public screenShake = 0;
  public hitMarkerTimerSec = 0;
  public playerHitTimerSec = 0;
  public pullUpWarning = false;
  public incomingWarning = false;
  public gatesClearedCount = 0;
  public liveryIndex = 0;
  public aircraftIndex = 0;
  public missionComplete = false;
  public missionStars = 0;
  public crashReason: CrashReason | null = null;
  public crashTimerSec = 0;
  public crashPos: Vec3Tuple | null = null;
  public maxGLoad = 1;
  public maxMach = 0;
  public airborneSec = 0;
  public killCamTimerSec = 0;

  private engineMult = 1;
  private turnMult = 1;
  private armorMult = 1;
  private weaponDmgMult = 1;
  private readonly terrainHeightAt: (x: number, z: number) => number;
  private accumulatorSec = 0;
  private prevSimTimeSec = 0;
  private readonly prevPlayerPos: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly prevPlayerQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly prevPlayerVel: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly prevGroundPos: [number, number, number][] = [];
  private readonly prevGroundHeading: number[] = [];
  private readonly renderGroundTargets: GroundTarget[] = [];
  private readonly renderTracers: TracerBolt[] = [];
  private readonly _slerpTmp: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  public tick = 0;
  public simTimeSec = 0;
  private lastProcessedInputSeq: number | null = null;
  private timeOfDayHours: number;
  private readonly humidity: number;
  private readonly turbidity: number;
  private missileSeq = 0;
  private fireCooldownSec = 0;
  private agmCooldownSec = 0;
  private cannonCooldownSec = 0;
  private cannonBarrelToggle = 0;
  private flareCooldownSec = 0;
  private flareActiveSec = 0;
  private aimRechargeSec = 0;
  private agmRechargeSec = 0;
  private flareRechargeSec = 0;
  private cannonRechargeDelaySec = 0;
  private wasSupersonic = false;
  private boostTimerSec = 0;

  constructor(config: WorldConfig) {
    this.id = config.id;
    this.seed = config.seed;
    this.careerLevel = config.careerLevel ?? null;
    this.sortie = config.careerLevel
      ? (config.careerLevel.stageNumber === 1 || config.careerLevel.stageNumber === 2 || config.careerLevel.stageNumber === 4 ? 'ocean-strike' : 'sunset-canyon')
      : (config.sortie ?? 'sunset-canyon');
    this.missionId = config.missionId ?? (this.sortie === 'ocean-strike' ? 'm1-ocean-strike' : 'm2-valley-intercept');
    this.waterLevelMeters = config.waterLevelMeters !== undefined
      ? config.waterLevelMeters
      : (this.sortie === 'ocean-strike' ? 90 : null);
    this.mode = config.mode;
    this.shardId = config.shardId;
    this.terrainRevision = config.terrainRevision;
    this.wfcRevision = config.wfcRevision;
    this.timeOfDayHours = config.timeOfDayHours;
    this.humidity = clamp(config.humidity, 0, 1);
    this.turbidity = clamp(config.turbidity, 1, 10);
    this.terrainHeightAt = config.terrainHeightAt ?? (() => 0);
    this.player = createInitialFighter('player-1', 'local');
    this.setupInitialLayout(config.spawnAiCount ?? 0);
    this.syncPrevAll();
  }

  private setupInitialLayout(quickPlayAiCount: number): void {
    this.aiAgents.length = 0;
    this.gates.length = 0;
    this.groundTargets.length = 0;
    this.bossHealth = 0;
    this.bossMaxHealth = 0;
    this.bossPhaseIndex = 1;
    this.bossBannerTimerSec = 0;
    this.bossBannerText = '';
    this.checkpointBannerTimerSec = 0;
    this.checkpointBannerText = '';
    this.enduranceElapsedSec = 0;
    this.careerKillsCount = 0;

    if (!this.careerLevel) {
      this.departureActive = false;
      this.departureTimerSec = 0;
      this.timeRemainingSec = null;
      this.player.position = this.sortie === 'ocean-strike' ? { x: 0, y: 270, z: 540 } : { x: 0, y: 310, z: 620 };
      this.player.velocity = { x: 0, y: 0, z: -285 };
      for (let i = 0; i < quickPlayAiCount; i++) this.spawnAiDrone(`drone-${i + 1}`, i);
      if (this.sortie === 'ocean-strike') this.spawnNavalFleet();
      else if (quickPlayAiCount > 0 && this.missionId !== 'm4-canyon-showdown') this.buildSkyGateCourse();
      return;
    }

    const lvl = this.careerLevel;
    this.timeRemainingSec = lvl.difficulty.timeLimitSec;
    this.departureActive = lvl.departureKind !== null;
    this.departureLiftoff = false;
    this.departureSpeedMps = 0;
    this.departureTimerSec = 0;
    this.sinkPuffTimers.clear();
    const waterY = this.waterLevelMeters ?? -999;

    if (this.departureActive) {
      const isCarrier = lvl.departureKind === 'carrier-deck';
      const isWaterDep = lvl.departureKind === 'seaside-runway' || lvl.departureKind === 'island-airfield';
      const deckY = isCarrier ? 106.2 : isWaterDep ? 96.5 : 108.6;
      this.departureSurface = isCarrier
        ? { kind: 'carrier', centerX: 0, centerZ: 620, startX: -4, startZ: 710, deckY, lengthMeters: 226, widthMeters: 64 }
        : { kind: 'runway', centerX: 0, centerZ: 570, startX: 0, startZ: 720, deckY, lengthMeters: 380, widthMeters: 58 };
      const gearOffsetY = 2.4;
      this.player.position = {
        x: this.departureSurface.startX,
        y: deckY + gearOffsetY,
        z: this.departureSurface.startZ,
      };
      this.player.velocity = { x: 0, y: 0, z: 0 };
      this.player.orientation = { x: 0, y: 0, z: 0, w: 1 };
      this.player.angularVelocity = { x: 0, y: 0, z: 0 };
      this.player.throttle = 0;
      this.player.aglMeters = 0;
      this.player.vfx.mach = 0;
      this.player.vfx.afterburner = false;
      this.player.vfx.shockDiamondIntensity = 0;
      this.player.vfx.wingtipVortexIntensity = 0;
      this.player.vfx.vaporConeIntensity = 0;
    } else {
      this.departureSurface = null;
      const groundAtSpawn = Math.max(waterY, this.terrainHeightAt(lvl.spawnPos[0], lvl.spawnPos[2]));
      this.player.position = {
        x: lvl.spawnPos[0],
        y: Math.max(groundAtSpawn + 120, lvl.spawnPos[1]),
        z: lvl.spawnPos[2],
      };
      this.player.velocity = { x: 0, y: 0, z: -260 };
      const initSpeed = vec3Length(this.player.velocity.x, this.player.velocity.y, this.player.velocity.z);
      this.player.aglMeters = Math.max(0, this.player.position.y - groundAtSpawn);
      this.player.vfx.mach = initSpeed / 340.29;
    }

    if (lvl.boss) {
      const bossHp = lvl.boss.maxHealth;
      this.bossHealth = bossHp;
      this.bossMaxHealth = bossHp;
      this.bossPhaseIndex = 1;
      this.bossBannerText = `${lvl.boss.code} ${lvl.boss.name} — PHASE 1/${lvl.boss.phaseCount}`;
      this.bossBannerTimerSec = 4.2;
      const bossEnt = createInitialFighter('boss-lead', 'ai');
      bossEnt.kind = 'drone';
      bossEnt.health = bossHp;
      const bossSpawnY = this.clearSpawnAltitude(0, -180, Math.max(waterY + 190, 340));
      bossEnt.position = { x: 0, y: bossSpawnY, z: -180 };
      bossEnt.velocity = { x: 0, y: 0, z: -270 };
      bossEnt.throttle = 0.94;
      this.aiAgents.push({
        entity: bossEnt,
        prevPos: { ...bossEnt.position },
        prevQuat: { ...bossEnt.orientation },
        prevVel: { ...bossEnt.velocity },
        orbitCenterX: 0,
        orbitCenterZ: -450,
        orbitRadius: this.sortie === 'ocean-strike' ? 680 : 410,
        targetAlt: bossSpawnY,
        phase: 0,
        fireCooldownSec: 4.5,
        respawnTimerSec: 0,
      });
      for (let i = 0; i < lvl.boss.escortCount; i++) {
        this.spawnAiDrone(`escort-${i + 1}`, i + 1);
      }
    } else {
      for (let i = 0; i < lvl.difficulty.enemyCount; i++) {
        this.spawnAiDrone(`drone-${i + 1}`, i);
        const slot = this.aiAgents[this.aiAgents.length - 1];
        if (slot) {
          slot.entity.health = Math.round(100 * lvl.difficulty.enemyHpScale);
          slot.fireCooldownSec = lvl.difficulty.enemyFireCooldownSec + i * 1.1;
        }
      }
    }

    if (lvl.difficulty.gateCount > 0) this.buildCareerGateCourse(lvl);
    if (lvl.difficulty.targetCount > 0) this.buildCareerTargets(lvl);
  }

  private ensureHomeShowcase(): HomeShowcaseController {
    if (!this.homeShowcase) {
      this.homeShowcase = new HomeShowcaseController({
        biome: this.sortie === 'ocean-strike' ? 'ocean' : 'canyon',
        seed: this.seed,
        sampleFloor: (x, z) => this.sampleObstacleFloor(x, z),
        getCarrierPos: () => {
          const c = this.groundTargets.find((g) => g.kind === 'carrier' && !g.sunkRemoved);
          return c ? [c.position[0], c.position[1], c.position[2]] : null;
        },
      });
    }
    return this.homeShowcase;
  }

  public resetHomeShowcase(): void {
    this.showcaseTimeSec = 0;
    this.lastShowcaseCamera = null;
    if (this.showcaseMode) {
      const ctrl = this.ensureHomeShowcase();
      ctrl.reset((x, z) => this.sampleObstacleFloor(x, z));
      const sc = ctrl.step(0, (x, z) => this.sampleObstacleFloor(x, z), this.showcaseReducedMotion);
      this.player.position.x = sc.position.x;
      this.player.position.y = sc.position.y;
      this.player.position.z = sc.position.z;
      this.player.velocity.x = sc.velocity.x;
      this.player.velocity.y = sc.velocity.y;
      this.player.velocity.z = sc.velocity.z;
      this.player.orientation.x = sc.orientation.x;
      this.player.orientation.y = sc.orientation.y;
      this.player.orientation.z = sc.orientation.z;
      this.player.orientation.w = sc.orientation.w;
      this.capturePrevRenderState();
      this.lastShowcaseCamera = sc.camera;
    } else if (this.homeShowcase) {
      this.homeShowcase.reset((x, z) => this.sampleObstacleFloor(x, z));
    }
  }

  public getHomeShowcaseCamera(): ShowcaseCameraDirective | null {
    return this.showcaseMode ? this.lastShowcaseCamera : null;
  }

  public getHomeShowcaseDebugState(): HomeShowcaseDebugState | null {
    return this.homeShowcase ? this.homeShowcase.getDebugState() : null;
  }

  /** Highest solid ground, water surface, naval vessel, or airbase structure at (x, z). */
  public sampleObstacleFloor(x: number, z: number): number {
    let floor = Math.max(this.waterLevelMeters ?? -999, this.terrainHeightAt(x, z));
    for (const gt of this.groundTargets) {
      if (gt.sunkRemoved) continue;
      const dx = x - gt.position[0];
      const dz = z - gt.position[2];
      const d2 = dx * dx + dz * dz;
      const sinkEase = gt.sinkProgress ?? 0;
      if (gt.kind === 'carrier') {
        if (d2 < 120 * 120) floor = Math.max(floor, gt.position[1] + 64 * (1 - sinkEase * 0.7));
      } else if (gt.kind === 'destroyer') {
        if (d2 < 68 * 68) floor = Math.max(floor, gt.position[1] + 46 * (1 - sinkEase * 0.7));
      } else if (gt.kind === 'oilrig') {
        if (d2 < 72 * 72) floor = Math.max(floor, gt.position[1] + 86 * (1 - sinkEase * 0.7));
      } else if (gt.alive && d2 < 46 * 46) {
        floor = Math.max(floor, gt.position[1] + 30);
      }
    }
    if (this.departureSurface) {
      const ds = this.departureSurface;
      if (Math.abs(x - ds.centerX) < ds.widthMeters * 0.6 && Math.abs(z - ds.centerZ) < ds.lengthMeters * 0.55) {
        floor = Math.max(floor, ds.deckY + (ds.kind === 'carrier' ? 46 : 4));
      }
    }
    for (const ob of this.structureObstacles) {
      const dx = x - ob.x;
      const dz = z - ob.z;
      if (dx * dx + dz * dz < ob.radius * ob.radius) {
        floor = Math.max(floor, ob.topY);
      }
    }
    return floor;
  }

  private clearSpawnAltitude(x: number, z: number, desiredY: number): number {
    let maxFloor = this.sampleObstacleFloor(x, z);
    maxFloor = Math.max(
      maxFloor,
      this.sampleObstacleFloor(x + 120, z),
      this.sampleObstacleFloor(x - 120, z),
      this.sampleObstacleFloor(x, z + 120),
      this.sampleObstacleFloor(x, z - 120),
    );
    return Math.max(desiredY, maxFloor + 115);
  }

  private findOpenWater(x: number, z: number, radiusMeters = 68, maxSeabedMeters = 81): [number, number] {
    const isClear = (cx: number, cz: number): boolean => {
      if (this.terrainHeightAt(cx, cz) >= maxSeabedMeters) return false;
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        if (this.terrainHeightAt(cx + Math.cos(ang) * radiusMeters, cz + Math.sin(ang) * radiusMeters) >= maxSeabedMeters) {
          return false;
        }
      }
      return true;
    };
    if (isClear(x, z)) return [x, z];
    for (let ring = 1; ring <= 8; ring++) {
      const r = ring * 85;
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2;
        const cx = Math.round(x + Math.cos(ang) * r);
        const cz = Math.round(z + Math.sin(ang) * r);
        if (isClear(cx, cz)) return [cx, cz];
      }
    }
    return [x, z];
  }

  private buildCareerGateCourse(lvl: CareerLevelSpec): void {
    this.gates.length = 0;
    const count = lvl.difficulty.gateCount;
    const waterY = this.waterLevelMeters ?? -999;
    const isOcean = this.sortie === 'ocean-strike';
    for (let i = 0; i < count; i++) {
      const t = i / Math.max(1, count - 1);
      let x = 0;
      let z = 120 - i * 240;
      let desiredY = isOcean ? 215 : 260;
      let yawRad = 0;

      switch (lvl.stageNumber) {
        case 1: {
          // Coastal Academy: gentle wide arc hugging the eastern bay shoreline, clear of western cliffs.
          x = 120 + Math.sin(t * Math.PI) * (240 + (lvl.indexInStage % 3) * 45);
          z = 160 - i * 235;
          desiredY = 205 + Math.sin(i * 0.9) * 24;
          yawRad = Math.cos(t * Math.PI) * 0.28;
          break;
        }
        case 2: {
          // Tropical Archipelago: sweeping lagoon slalom weaving around coral islands & central spire.
          const amp = 340 + (lvl.indexInStage % 3) * 40;
          x = Math.sin(t * Math.PI * 2.2 + lvl.indexInStage * 0.25) * amp;
          z = 140 - i * 230;
          desiredY = 195 + Math.cos(i * 1.15) * 32;
          yawRad = Math.cos(t * Math.PI * 2.2) * 0.44;
          break;
        }
        case 3: {
          // Himalayan Passage: tracks the S-curved glacial valley between towering 1,350 m snow peaks!
          z = 160 - i * 245;
          const valleyCx = Math.sin(((z - 600) / 4096) * Math.PI * 2) * 235;
          x = valleyCx + Math.sin(t * Math.PI * 1.6 + lvl.indexInStage * 0.3) * 95;
          desiredY = 285 + Math.sin(t * Math.PI) * 58;
          yawRad = Math.cos(((z - 600) / 4096) * Math.PI * 2) * 0.32;
          break;
        }
        case 4: {
          // Ocean Carrier Zone: low fleet-overflight corridor sweeping over the carrier & escort ring.
          x = i === 0 ? 0 : Math.sin(t * Math.PI * 1.5 + lvl.indexInStage * 0.2) * 290;
          z = 80 - i * 250;
          desiredY = 190 + (i % 2) * 28;
          yawRad = Math.cos(t * Math.PI * 1.5) * 0.34;
          break;
        }
        case 5: {
          // Storm Highlands: sharper crosswind zigzag climbing between stepped mesas & storm crags.
          x = 140 + ((i % 2 === 0 ? -1 : 1) * (170 + (i * 18))) * (i === 0 ? 0.25 : 1);
          z = 120 - i * 235;
          desiredY = 275 + Math.sin(i * 1.3) * 44;
          yawRad = (i % 2 === 0 ? 0.32 : -0.32);
          break;
        }
        case 6: {
          // Apex Frontier: symmetrical funnel aimed straight toward the twin-monolith citadel gate!
          x = Math.sin(t * Math.PI * 2.0) * 210 * (1 - t * 0.65);
          z = 140 - i * 245;
          desiredY = 265 + t * 85;
          yawRad = Math.cos(t * Math.PI * 2.0) * 0.24;
          break;
        }
      }

      const gnd = Math.max(waterY, this.terrainHeightAt(x, z));
      const y = Math.max(desiredY, gnd + (isOcean ? 78 : 96));
      this.gates.push({
        id: `cgate-${i + 1}`,
        position: [Math.round(x), Math.round(y), Math.round(z)],
        radiusMeters: lvl.difficulty.gateRadiusMeters,
        yawRad,
        cleared: false,
        order: i,
      });
    }
  }

  private buildCareerTargets(lvl: CareerLevelSpec): void {
    this.groundTargets.length = 0;
    const count = lvl.difficulty.targetCount;
    if (this.sortie === 'ocean-strike') {
      const sea = 90;
      const stagePools: Readonly<Record<number, readonly GroundTarget[]>> = {
        1: [
          { id: 'c1-rig-1', kind: 'oilrig', position: [240, sea, -360], headingRad: 0.2, speedMps: 0, hitRadiusMeters: 62, health: 100, maxHealth: 100, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 6.2 },
          { id: 'c1-ddg-1', kind: 'destroyer', position: [140, sea, -920], headingRad: 1.05, speedMps: 6.5, hitRadiusMeters: 60, health: 115, maxHealth: 115, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 5.0 },
          { id: 'c1-rig-2', kind: 'oilrig', position: [860, sea, -620], headingRad: 0.5, speedMps: 0, hitRadiusMeters: 62, health: 115, maxHealth: 115, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 6.4 },
          { id: 'c1-ddg-2', kind: 'destroyer', position: [380, sea, -200], headingRad: 1.4, speedMps: 7.0, hitRadiusMeters: 60, health: 120, maxHealth: 120, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 5.2 },
          { id: 'c1-carrier-1', kind: 'carrier', position: [680, sea, -1060], headingRad: 0.95, speedMps: 5.5, hitRadiusMeters: 92, health: 210, maxHealth: 210, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 4.4 },
        ],
        2: [
          { id: 'c2-rig-1', kind: 'oilrig', position: [40, sea, -360], headingRad: 0.1, speedMps: 0, hitRadiusMeters: 62, health: 110, maxHealth: 110, alive: true, burning: true, smokeTimer: 0, aaCooldownSec: 5.6 },
          { id: 'c2-ddg-1', kind: 'destroyer', position: [-260, sea, -760], headingRad: 1.2, speedMps: 8.0, hitRadiusMeters: 60, health: 125, maxHealth: 125, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 4.6 },
          { id: 'c2-rig-2', kind: 'oilrig', position: [360, sea, -820], headingRad: 0.4, speedMps: 0, hitRadiusMeters: 62, health: 120, maxHealth: 120, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 5.8 },
          { id: 'c2-ddg-2', kind: 'destroyer', position: [-340, sea, -280], headingRad: -1.1, speedMps: 8.5, hitRadiusMeters: 60, health: 130, maxHealth: 130, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 4.6 },
          { id: 'c2-carrier-1', kind: 'carrier', position: [220, sea, -420], headingRad: 1.15, speedMps: 6.2, hitRadiusMeters: 92, health: 225, maxHealth: 225, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 3.9 },
        ],
        4: [
          { id: 'c4-carrier-1', kind: 'carrier', position: [0, sea, -280], headingRad: 0.0, speedMps: 6.5, hitRadiusMeters: 92, health: 245, maxHealth: 245, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 3.6 },
          { id: 'c4-ddg-1', kind: 'destroyer', position: [-380, sea, -540], headingRad: 0.15, speedMps: 8.5, hitRadiusMeters: 60, health: 135, maxHealth: 135, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 4.1 },
          { id: 'c4-ddg-2', kind: 'destroyer', position: [400, sea, -490], headingRad: -0.18, speedMps: 8.5, hitRadiusMeters: 60, health: 135, maxHealth: 135, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 4.2 },
          { id: 'c4-ddg-3', kind: 'destroyer', position: [40, sea, -880], headingRad: 0.05, speedMps: 8.0, hitRadiusMeters: 60, health: 140, maxHealth: 140, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 4.0 },
          { id: 'c4-rig-1', kind: 'oilrig', position: [-620, sea, -920], headingRad: 0.3, speedMps: 0, hitRadiusMeters: 62, health: 130, maxHealth: 130, alive: true, burning: true, smokeTimer: 0, aaCooldownSec: 5.2 },
        ],
      };
      const pool = stagePools[lvl.stageNumber] ?? stagePools[1]!;
      for (let i = 0; i < Math.min(count, pool.length); i++) {
        const p = pool[i]!;
        const [wx, wz] = this.findOpenWater(p.position[0], p.position[2], p.kind === 'carrier' ? 95 : 68, 82);
        this.groundTargets.push({ ...p, position: [wx, sea, wz] });
      }
    } else {
      const stageSpots: Readonly<Record<number, readonly [number, number, 'fuel' | 'radar'][]>> = {
        3: [
          [65, -420, 'radar'],
          [-110, -760, 'fuel'],
          [140, -1080, 'radar'],
          [-160, -1280, 'fuel'],
        ],
        5: [
          [260, -520, 'radar'],
          [120, -820, 'fuel'],
          [320, -1060, 'radar'],
          [60, -1320, 'fuel'],
        ],
        6: [
          [-150, -540, 'radar'],
          [150, -540, 'radar'],
          [-120, -1020, 'fuel'],
          [120, -1020, 'fuel'],
        ],
      };
      const spots = stageSpots[lvl.stageNumber] ?? stageSpots[3]!;
      for (let i = 0; i < Math.min(count, spots.length); i++) {
        const [sx, sz, kind] = spots[i]!;
        const y = this.terrainHeightAt(sx, sz);
        this.groundTargets.push({
          id: `c${lvl.stageNumber}-gnd-${i + 1}`,
          kind,
          position: [sx, y + 6, sz],
          headingRad: 0,
          speedMps: 0,
          hitRadiusMeters: 42,
          health: 100 + (lvl.stageNumber - 3) * 15,
          maxHealth: 100 + (lvl.stageNumber - 3) * 15,
          alive: true,
          burning: false,
          smokeTimer: 0,
          aaCooldownSec: 99,
        });
      }
    }
    this.syncPrevGroundTargets();
  }

  public skipDeparture(): void {
    if (!this.departureActive || !this.careerLevel) return;
    this.departureActive = false;
    this.departureLiftoff = true;
    this.departureSpeedMps = 260;
    this.departureTimerSec = this.departureDurationSec;
    const waterY = this.waterLevelMeters ?? -999;
    const gnd = Math.max(waterY, this.terrainHeightAt(0, 420));
    this.player.position = { x: 0, y: Math.max(gnd + 125, this.sortie === 'ocean-strike' ? 235 : 275), z: 420 };
    this.player.velocity = { x: 0, y: 0, z: -260 };
    this.player.orientation = { x: 0, y: 0, z: 0, w: 1 };
    this.player.throttle = 0.85;
    this.player.aglMeters = Math.max(0, this.player.position.y - gnd);
    this.player.vfx.mach = 260 / 340.29;
    this.player.vfx.afterburner = true;
    this.player.vfx.shockDiamondIntensity = 0.72;
    this.syncPrevAll();
  }

  public getDepartureStatus(isTouch = false): {
    readonly active: boolean;
    readonly progress: number;
    readonly stageLabel: string;
    readonly prompt: string;
  } | null {
    if (!this.departureActive || !this.careerLevel) return null;
    const surf = this.departureSurface?.kind === 'carrier' ? 'CARRIER DECK' : 'RUNWAY';
    const spd = this.departureSpeedMps;
    const p = !this.departureLiftoff
      ? clamp(spd / 120, 0, 0.5)
      : clamp(0.5 + (this.player.aglMeters / 52) * 0.5, 0.5, 1);
    const boostHint = isTouch ? 'SPEED +' : 'SHIFT/+';
    const liftHint = isTouch ? 'Pull Stick UP' : 'Pull UP (W/↑)';
    const prompt = !this.departureLiftoff
      ? spd < 4
        ? `STATIONARY ON ${surf} — Hold ${boostHint} to throttle up`
        : spd < 68
          ? `ROLLING (${Math.round(spd * 3.6)} kph) — Hold ${boostHint}`
          : `V1 ROTATE — ${liftHint} to lift off!`
      : 'CLIMBING OUT — Steer toward the first gate!';
    return { active: true, progress: p, stageLabel: this.careerLevel.startLocationLabel.toUpperCase(), prompt };
  }

  public getBossStatus(): {
    readonly code: string;
    readonly name: string;
    readonly hp: number;
    readonly maxHp: number;
    readonly phase: number;
    readonly phaseCount: number;
    readonly phaseName: string;
    readonly accentHex: string;
    readonly bannerText: string;
  } | null {
    const boss = this.careerLevel?.boss;
    if (!boss) return null;
    const slot = this.aiAgents.find((a) => a.entity.id === 'boss-lead');
    const hp = slot && slot.entity.alive ? Math.max(0, Math.round(slot.entity.health)) : 0;
    const phaseName = boss.phaseNames[Math.max(0, Math.min(boss.phaseNames.length - 1, this.bossPhaseIndex - 1))] ?? 'Phase';
    return {
      code: boss.code,
      name: boss.name,
      hp,
      maxHp: boss.maxHealth,
      phase: this.bossPhaseIndex,
      phaseCount: boss.phaseCount,
      phaseName,
      accentHex: boss.accentHex,
      bannerText: this.bossBannerTimerSec > 0 ? this.bossBannerText : '',
    };
  }

  public computeCareerStars(): 1 | 2 | 3 {
    const hp = this.player.health;
    const rem = this.timeRemainingSec ?? 99;
    if (this.careerLevel?.boss) return hp >= 60 ? 3 : hp >= 35 ? 2 : 1;
    if (this.careerLevel?.difficulty.timeLimitSec && rem < 10) return 1;
    if (hp >= 75 && rem >= 18) return 3;
    if (hp >= 50) return 2;
    return 1;
  }

  public applyHangarProgress(progress: HangarProgress): void {
    const clsIdx = Math.max(0, Math.min(AIRCRAFT_CLASSES.length - 1, Math.floor(progress.aircraftIndex ?? 0)));
    const cls = AIRCRAFT_CLASSES[clsIdx] ?? AIRCRAFT_CLASSES[0]!;
    this.aircraftIndex = clsIdx;
    this.engineMult = cls.engineBonus * (1 + Math.max(0, progress.engineLevel) * 0.08);
    this.turnMult = 1 + Math.max(0, progress.turnLevel ?? 0) * 0.09;
    this.armorMult = cls.armorBonus * (1 + Math.max(0, progress.armorLevel) * 0.18);
    this.weaponDmgMult = cls.dmgBonus * (1 + Math.max(0, progress.weaponsLevel) * 0.22);
    this.maxAmmoMissiles = 4 + cls.aimBonus + Math.min(4, Math.max(0, progress.weaponsLevel));
    this.maxAmmoAgm = 2 + cls.agmBonus + Math.min(2, Math.floor(Math.max(0, progress.weaponsLevel) / 2));
    this.maxAmmoCannon = 120 + Math.max(0, progress.weaponsLevel) * 30;
    this.maxAmmoFlares = 2 + Math.max(0, Math.floor(progress.countermeasuresLevel ?? 0));
    this.ammoMissiles = this.maxAmmoMissiles;
    this.ammoAgm = this.maxAmmoAgm;
    this.ammoCannon = this.maxAmmoCannon;
    this.ammoFlares = this.maxAmmoFlares;
    this.liveryIndex = Math.max(0, Math.floor(progress.liveryIndex));
  }

  public getMissionObjective(): { readonly label: string; readonly done: number; readonly total: number } {
    if (this.careerLevel) {
      const lvl = this.careerLevel;
      if (lvl.boss) {
        const boss = this.aiAgents.find((a) => a.entity.id === 'boss-lead');
        const hp = boss && boss.entity.alive ? Math.max(0, Math.round(boss.entity.health)) : 0;
        return { label: lvl.boss.code, done: lvl.boss.maxHealth - hp, total: lvl.boss.maxHealth };
      }
      if (lvl.difficulty.enduranceSec !== null) {
        const targetSec = Math.round(lvl.difficulty.enduranceSec);
        return { label: 'HOLD', done: Math.min(targetSec, Math.floor(this.enduranceElapsedSec)), total: targetSec };
      }
      if (lvl.activity === 'intercept') {
        const total = Math.max(1, lvl.difficulty.enemyCount);
        return { label: 'JETS', done: Math.min(total, this.careerKillsCount), total };
      }
      const gTotal = this.gates.length;
      const gDone = this.gates.filter((g) => g.cleared).length;
      const tTotal = this.groundTargets.length;
      const tDone = this.groundTargets.filter((g) => !g.alive).length;
      if (gTotal + tTotal > 0) {
        return { label: gTotal > 0 && tTotal === 0 ? 'GATES' : tTotal > 0 && gTotal === 0 ? 'TARGETS' : 'OBJ', done: gDone + tDone, total: gTotal + tTotal };
      }
      return { label: 'FLY', done: this.departureActive ? 0 : 1, total: 1 };
    }
    if (this.sortie === 'ocean-strike') {
      const total = this.groundTargets.length;
      const done = this.groundTargets.filter((g) => !g.alive).length;
      return { label: 'FLEET', done, total };
    }
    if (this.missionId === 'm4-canyon-showdown') {
      const aTotal = this.aiAgents.length;
      const aDone = this.aiAgents.filter((a) => !a.entity.alive).length;
      const tTotal = this.groundTargets.length;
      const tDone = this.groundTargets.filter((g) => !g.alive).length;
      return { label: 'HOSTILES', done: aDone + tDone, total: aTotal + tTotal };
    }
    const gTotal = this.gates.length;
    const gDone = this.gates.filter((g) => g.cleared).length;
    const tTotal = this.groundTargets.length;
    const tDone = this.groundTargets.filter((g) => !g.alive).length;
    return { label: 'OBJ', done: gDone + tDone, total: gTotal + tTotal };
  }

  private checkMissionComplete(): void {
    if (this.missionComplete || !this.player.alive) return;
    if (this.careerLevel && this.departureActive) return;
    const obj = this.getMissionObjective();
    if (obj.total > 0 && obj.done >= obj.total) {
      this.missionComplete = true;
      this.missionStars = this.careerLevel
        ? this.computeCareerStars()
        : (this.player.health >= 70 ? 3 : this.player.health >= 40 ? 2 : 1);
      this.activeWarnings = [];
      this.pendingEvents.push({
        kind: 'mission-complete',
        position: [this.player.position.x, this.player.position.y, this.player.position.z],
        intensity: 1,
      });
    }
  }

  private spawnNavalFleet(): void {
    this.groundTargets.length = 0;
    const isArmada = this.missionId === 'm3-iron-armada';
    const carrierHp = isArmada ? 260 : 220;
    const ddgHp = isArmada ? 145 : 120;
    const aaScale = isArmada ? 0.8 : 1.0;
    const sea = 90;
    // Open-water offshore coordinates well clear of island hillsides & warships.
    const rig1X = -350;
    const rig1Z = -600;
    const rig2X = 460;
    const rig2Z = -820;
    this.groundTargets.push(
      {
        id: 'carrier-1',
        kind: 'carrier',
        position: [15, sea, -255],
        headingRad: 1.05,
        speedMps: isArmada ? 7.8 : 6.5,
        hitRadiusMeters: 92,
        health: carrierHp,
        maxHealth: carrierHp,
        alive: true,
        burning: false,
        smokeTimer: 0,
        aaCooldownSec: 3.8 * aaScale,
      },
      {
        id: 'ddg-1',
        kind: 'destroyer',
        position: [285, sea, -20],
        headingRad: 1.15,
        speedMps: isArmada ? 10.2 : 9.0,
        hitRadiusMeters: 58,
        health: ddgHp,
        maxHealth: ddgHp,
        alive: true,
        burning: false,
        smokeTimer: 0,
        aaCooldownSec: 2.6 * aaScale,
      },
      {
        id: 'ddg-2',
        kind: 'destroyer',
        position: [-250, sea, -125],
        headingRad: 1.35,
        speedMps: isArmada ? 9.6 : 8.5,
        hitRadiusMeters: 58,
        health: ddgHp,
        maxHealth: ddgHp,
        alive: true,
        burning: false,
        smokeTimer: 0,
        aaCooldownSec: 4.5 * aaScale,
      },
      {
        id: 'ddg-3',
        kind: 'destroyer',
        position: [265, sea, -520],
        headingRad: -1.18,
        speedMps: isArmada ? 6.2 : 5.0,
        hitRadiusMeters: 58,
        health: isArmada ? 100 : 70,
        maxHealth: ddgHp,
        alive: true,
        burning: true,
        smokeTimer: 0,
        aaCooldownSec: 5.2 * aaScale,
      },
      {
        id: 'rig-1',
        kind: 'oilrig',
        position: [rig1X, sea, rig1Z],
        headingRad: 0,
        speedMps: 0,
        hitRadiusMeters: 58,
        health: isArmada ? 110 : 90,
        maxHealth: 120,
        alive: true,
        burning: true,
        smokeTimer: 0,
        aaCooldownSec: 6.0,
      },
      {
        id: 'rig-2',
        kind: 'oilrig',
        position: [rig2X, sea, rig2Z],
        headingRad: 0.4,
        speedMps: 0,
        hitRadiusMeters: 58,
        health: 120,
        maxHealth: 120,
        alive: true,
        burning: false,
        smokeTimer: 0,
        aaCooldownSec: 6.5,
      },
    );
    this.syncPrevGroundTargets();
  }

  public syncGroundTargetsFromManifest(manifest: WfcSeedManifest): void {
    // Always register solid WFC building envelopes so AI aircraft avoid towers & hangars on EVERY map!
    this.structureObstacles.length = 0;
    for (const m of manifest.modules) {
      if (m.category === 'empty' || m.category === 'runway' || m.category === 'road') continue;
      const gnd = this.terrainHeightAt(m.worldPositionMeters[0], m.worldPositionMeters[2]);
      const radius = m.category === 'hangar' ? 36 : m.category === 'tower' ? 24 : 26;
      const height = m.category === 'tower' ? 50 : m.category === 'hangar' ? 22 : 16;
      this.structureObstacles.push({
        x: m.worldPositionMeters[0],
        z: m.worldPositionMeters[2],
        radius,
        topY: gnd + height,
      });
    }
    if (this.careerLevel) return;
    if (this.sortie === 'ocean-strike') {
      if (this.groundTargets.length === 0) this.spawnNavalFleet();
      return;
    }
    this.groundTargets.length = 0;
    let idx = 0;
    for (const m of manifest.modules) {
      if (m.category === 'fuel' || m.category === 'radar') {
        const y = this.terrainHeightAt(m.worldPositionMeters[0], m.worldPositionMeters[2]);
        this.groundTargets.push({
          id: `gnd-${++idx}`,
          kind: m.category === 'fuel' ? 'fuel' : 'radar',
          position: [m.worldPositionMeters[0], y + 6, m.worldPositionMeters[2]],
          headingRad: 0,
          speedMps: 0,
          hitRadiusMeters: 34,
          health: 100,
          maxHealth: 100,
          alive: true,
          burning: false,
          smokeTimer: 0,
          aaCooldownSec: 99,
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
        {
          id: 'gnd-1', kind: 'fuel', position: [bx + 110, y1 + 6, bz - 40],
          headingRad: 0, speedMps: 0, hitRadiusMeters: 34, health: 100, maxHealth: 100, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 99,
        },
        {
          id: 'gnd-2', kind: 'radar', position: [bx - 120, y2 + 6, bz + 50],
          headingRad: 0, speedMps: 0, hitRadiusMeters: 34, health: 100, maxHealth: 100, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 99,
        },
      );
    }
    this.syncPrevGroundTargets();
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
      [-280, 360, -560, 0.90],
      [40, 440, -760, 0.94],
    ];
    const preset = offsets[index] ?? [180 * (index + 1), 360, -250 * index, 0.88];
    const safeY = this.clearSpawnAltitude(preset[0], preset[2], preset[1]);
    const drone = createInitialFighter(id, 'ai');
    drone.kind = 'drone';
    drone.health = this.missionId === 'm4-canyon-showdown' && index === 0 ? 145 : 100;
    drone.position = { x: preset[0], y: safeY, z: preset[2] };
    drone.velocity = { x: 0, y: 0, z: -265 };
    drone.throttle = preset[3];
    const fireBase = this.missionId === 'm4-canyon-showdown' ? 4.2 : 5.5;
    const fireStep = this.missionId === 'm4-canyon-showdown' ? 1.5 : 2.0;
    const isCanyon = this.sortie !== 'ocean-strike';
    this.aiAgents.push({
      entity: drone,
      prevPos: { ...drone.position },
      prevQuat: { ...drone.orientation },
      prevVel: { ...drone.velocity },
      orbitCenterX: 0,
      orbitCenterZ: -500,
      orbitRadius: isCanyon ? 380 + index * 65 : 700 + index * 140,
      targetAlt: safeY,
      phase: index * 1.4,
      fireCooldownSec: fireBase + index * fireStep,
      respawnTimerSec: 0,
    });
  }

  public drainEvents(): WorldEvent[] {
    if (this.pendingEvents.length === 0) return [];
    const copy = this.pendingEvents.slice();
    this.pendingEvents.length = 0;
    return copy;
  }

  public drainScoreEvents(): ScoreEvent[] {
    if (this.pendingScoreEvents.length === 0) return [];
    const copy = this.pendingScoreEvents.slice();
    this.pendingScoreEvents.length = 0;
    return copy;
  }

  public resetPlayer(): void {
    const fresh = createInitialFighter('player-1', 'local');
    this.player.position = this.sortie === 'ocean-strike' ? { x: 0, y: 270, z: 540 } : { x: 0, y: 310, z: 620 };
    this.player.velocity = { x: 0, y: 0, z: -285 };
    this.player.orientation = fresh.orientation;
    this.player.angularVelocity = fresh.angularVelocity;
    this.player.throttle = 0.82;
    this.player.health = 100;
    this.player.alive = true;
    this.player.fuel = 100;
    this.player.gLoad = 1.0;
    this.player.stallActive = false;
    this.player.overGActive = false;
    this.player.overspeedActive = false;
    this.player.blackoutFactor = 0;
    this.player.redoutFactor = 0;
    this.player.vfx = fresh.vfx;
    this.missiles.length = 0;
    this.tracers.length = 0;
    this.activeWarnings = [];
    this.missionComplete = false;
    this.showcaseTimeSec = 0;
    this.lastShowcaseCamera = null;
    if (this.homeShowcase) {
      this.homeShowcase.reset((x, z) => this.sampleObstacleFloor(x, z));
    }
    this.missionStars = 0;
    this.crashReason = null;
    this.crashTimerSec = 0;
    this.crashPos = null;
    this.maxGLoad = 1;
    this.maxMach = 0;
    this.airborneSec = 0;
    this.killCamTimerSec = 0;
    this.shotsFiredCount = 0;
    this.shotsHitCount = 0;
    this.pendingScoreEvents.length = 0;
    for (const g of this.gates) g.cleared = false;
    this.ammoMissiles = this.maxAmmoMissiles;
    this.ammoAgm = this.maxAmmoAgm;
    this.ammoCannon = this.maxAmmoCannon;
    this.ammoFlares = this.maxAmmoFlares;
    this.aimRechargeSec = 0;
    this.agmRechargeSec = 0;
    this.flareRechargeSec = 0;
    this.playerHitTimerSec = 0;
    this.screenShake = 0;
    this.incomingWarning = false;
    this.pullUpWarning = false;
    if (this.careerLevel) {
      this.setupInitialLayout(0);
      this.syncPrevAll();
      return;
    }
    if (this.sortie === 'ocean-strike') {
      this.spawnNavalFleet();
    } else if (this.missionId === 'm4-canyon-showdown') {
      const savedCount = this.aiAgents.length;
      this.aiAgents.length = 0;
      for (let i = 0; i < savedCount; i++) this.spawnAiDrone(`drone-${i + 1}`, i);
      for (const gt of this.groundTargets) {
        gt.alive = true;
        gt.health = gt.maxHealth;
        gt.burning = false;
      }
    }
    this.syncPrevAll();
  }

  public fireCannon(): boolean {
    if (this.cannonCooldownSec > 0 || this.ammoCannon <= 0 || !this.player.alive) return false;
    this.cannonCooldownSec = 0.08;
    this.cannonRechargeDelaySec = 0.45;
    this.ammoCannon = Math.max(0, this.ammoCannon - 1);
    this.shotsFiredCount += 1;
    quatRotateVec3Into(this.player.orientation, 0, 0, -1, _fwdTmp);
    quatRotateVec3Into(this.player.orientation, 1, 0, 0, _rightTmp);
    const side = this.cannonBarrelToggle % 2 === 0 ? -1.4 : 1.4;
    this.cannonBarrelToggle += 1;

    const muzzleSpeed = 940;
    const x = this.player.position.x + _rightTmp.x * side + _fwdTmp.x * 8;
    const y = this.player.position.y + _rightTmp.y * side + _fwdTmp.y * 8;
    const z = this.player.position.z + _rightTmp.z * side + _fwdTmp.z * 8;

    if (this.tracers.length > 72) this.tracers.shift();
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
    this.flareCooldownSec = 0.65;
    this.flareActiveSec = 2.8;
    this.ammoFlares -= 1;
    if (this.flareRechargeSec <= 0) this.flareRechargeSec = 7.0;
    this.pendingEvents.push({
      kind: 'flare-pop',
      position: [this.player.position.x, this.player.position.y, this.player.position.z],
      intensity: 1,
    });
    return true;
  }

  public fireMissile(): boolean {
    if (this.fireCooldownSec > 0 || this.missiles.length >= 10 || !this.player.alive) return false;
    if (this.ammoMissiles <= 0) return false;
    this.fireCooldownSec = 0.38;
    this.ammoMissiles -= 1;
    this.shotsFiredCount += 1;
    if (this.aimRechargeSec <= 0) this.aimRechargeSec = 5.0;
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
    this.missiles.push({
      entity: m,
      prevPos: { ...m.position },
      prevQuat: { ...m.orientation },
      prevVel: { ...m.velocity },
      lifeSec: 5.5,
      targetId: this.lockedTargetId,
      fromPlayer: true,
      isAgm: false,
    });
    this.screenShake = Math.min(1, this.screenShake + 0.18);
    this.pendingEvents.push({
      kind: 'missile-launch',
      position: [m.position.x, m.position.y, m.position.z],
      intensity: 0.9,
    });
    return true;
  }

  public fireAgm(): boolean {
    if (this.agmCooldownSec > 0 || this.missiles.length >= 10 || !this.player.alive) return false;
    if (this.ammoAgm <= 0) return false;
    this.agmCooldownSec = 0.6;
    this.ammoAgm -= 1;
    this.shotsFiredCount += 1;
    if (this.agmRechargeSec <= 0) this.agmRechargeSec = 8.5;

    // Prefer nearest alive ship / oilrig / ground target ahead of the aircraft.
    let targetId: string | null = null;
    let bestD = Infinity;
    quatRotateVec3Into(this.player.orientation, 0, 0, -1, _fwdTmp);
    for (const gt of this.groundTargets) {
      if (!gt.alive) continue;
      const rx = gt.position[0] - this.player.position.x;
      const ry = gt.position[1] - this.player.position.y;
      const rz = gt.position[2] - this.player.position.z;
      const d = vec3Length(rx, ry, rz);
      if (d < bestD && (rx * _fwdTmp.x + ry * _fwdTmp.y + rz * _fwdTmp.z) / Math.max(d, 1) > 0.35) {
        bestD = d;
        targetId = gt.id;
      }
    }
    if (!targetId) targetId = this.lockedTargetId;

    const m = createInitialFighter(`agm-${++this.missileSeq}`, 'local');
    m.kind = 'missile';
    m.orientation = { ...this.player.orientation };
    const speed = vec3Length(this.player.velocity.x, this.player.velocity.y, this.player.velocity.z) + 210;
    m.position = {
      x: this.player.position.x + _fwdTmp.x * 9.0,
      y: this.player.position.y + _fwdTmp.y * 9.0 - 1.6,
      z: this.player.position.z + _fwdTmp.z * 9.0,
    };
    m.velocity = {
      x: _fwdTmp.x * speed,
      y: _fwdTmp.y * speed - 18,
      z: _fwdTmp.z * speed,
    };
    m.throttle = 1;
    m.vfx.afterburner = true;
    m.vfx.shockDiamondIntensity = 1;
    m.vfx.shockDiamondFrequency = 4.2;
    this.missiles.push({
      entity: m,
      prevPos: { ...m.position },
      prevQuat: { ...m.orientation },
      prevVel: { ...m.velocity },
      lifeSec: 7.0,
      targetId,
      fromPlayer: true,
      isAgm: true,
    });
    this.screenShake = Math.min(1, this.screenShake + 0.25);
    this.pendingEvents.push({
      kind: 'agm-launch',
      position: [m.position.x, m.position.y, m.position.z],
      intensity: 1.2,
    });
    return true;
  }

  public stepFixed(input: PilotInput, dtSec: number = FIXED_DT_SEC): void {
    this.capturePrevRenderState();
    const clampedDt = clamp(dtSec, 1e-5, MAX_FIXED_DT_SEC);
    this.fireCooldownSec = Math.max(0, this.fireCooldownSec - clampedDt);
    this.agmCooldownSec = Math.max(0, this.agmCooldownSec - clampedDt);
    this.cannonCooldownSec = Math.max(0, this.cannonCooldownSec - clampedDt);
    this.flareCooldownSec = Math.max(0, this.flareCooldownSec - clampedDt);
    this.flareActiveSec = Math.max(0, this.flareActiveSec - clampedDt);
    this.hitMarkerTimerSec = Math.max(0, this.hitMarkerTimerSec - clampedDt);
    this.playerHitTimerSec = Math.max(0, this.playerHitTimerSec - clampedDt);
    this.killCamTimerSec = Math.max(0, this.killCamTimerSec - clampedDt);
    this.comboTimerSec = Math.max(0, this.comboTimerSec - clampedDt);
    if (this.comboTimerSec <= 0) this.combo = 1;
    this.screenShake = Math.max(0, this.screenShake - clampedDt * 2.4);

    if (this.showcaseMode) {
      // Dedicated Home-screen cinematic route controller: never alters player physics, damage, fuel, or score.
      this.showcaseTimeSec += clampedDt;
      const ctrl = this.ensureHomeShowcase();
      const sc = ctrl.step(clampedDt, (x, z) => this.sampleObstacleFloor(x, z), this.showcaseReducedMotion);
      this.player.position.x = sc.position.x;
      this.player.position.y = sc.position.y;
      this.player.position.z = sc.position.z;
      this.player.velocity.x = sc.velocity.x;
      this.player.velocity.y = sc.velocity.y;
      this.player.velocity.z = sc.velocity.z;
      this.player.orientation.x = sc.orientation.x;
      this.player.orientation.y = sc.orientation.y;
      this.player.orientation.z = sc.orientation.z;
      this.player.orientation.w = sc.orientation.w;
      this.player.angularVelocity.x = 0;
      this.player.angularVelocity.y = 0;
      this.player.angularVelocity.z = 0;
      this.player.throttle = sc.camera.reducedMotion ? 0.45 : 0.72;
      this.player.health = 100;
      this.player.alive = true;
      this.player.fuel = 100;
      this.player.gLoad = 1.0 + Math.abs(sc.bankRad) * 0.55;
      this.player.stallActive = false;
      this.player.overGActive = false;
      this.player.overspeedActive = false;
      this.player.blackoutFactor = 0;
      this.player.redoutFactor = 0;
      this.player.aglMeters = Math.max(0, sc.position.y - sc.floorHere);
      this.player.vfx.mach = sc.speedMps / 340.29;
      this.player.vfx.afterburner = sc.afterburner;
      this.player.vfx.shockDiamondIntensity = sc.shockIntensity;
      this.player.vfx.wingtipVortexIntensity = sc.vortexIntensity;
      this.player.vfx.vaporConeIntensity = 0;
      this.lastShowcaseCamera = sc.camera;
      this.activeWarnings = [];
      this.incomingWarning = false;
      this.pullUpWarning = false;
      this.missionComplete = false;
      this.crashReason = null;
      this.crashTimerSec = 0;
      this.crashPos = null;
      // Gentle ambient ship wakes kept strictly inside open water without flak firing or damage.
      if (!this.showcaseReducedMotion) {
        const seaLevel = this.waterLevelMeters ?? 90;
        for (const gt of this.groundTargets) {
          if (gt.alive && gt.speedMps > 0 && (gt.kind === 'carrier' || gt.kind === 'destroyer')) {
            const fwdX = -Math.sin(gt.headingRad);
            const fwdZ = -Math.cos(gt.headingRad);
            const snx = gt.position[0] + fwdX * gt.speedMps * 0.35 * clampedDt;
            const snz = gt.position[2] + fwdZ * gt.speedMps * 0.35 * clampedDt;
            const outOfBox = Math.abs(snx) > 1100 || snz < -1300 || snz > 400;
            const hitsLand = this.terrainHeightAt(snx + fwdX * 85, snz + fwdZ * 85) > seaLevel - 2;
            if (outOfBox || hitsLand) {
              const tx = -gt.position[0];
              const tz = -350 - gt.position[2];
              gt.headingRad = Math.atan2(-tx, -tz);
              gt.position[0] = clamp(gt.position[0], -1095, 1095);
              gt.position[2] = clamp(gt.position[2], -1295, 395);
            } else {
              gt.position[0] = snx;
              gt.position[2] = snz;
            }
          }
        }
        // Keep distant ambient jets safely cruising above terrain with zero enemy fire.
        for (let i = 0; i < this.aiAgents.length; i++) {
          const a = this.aiAgents[i];
          if (!a || !a.entity.alive) continue;
          const ang = (i / Math.max(1, this.aiAgents.length)) * Math.PI * 2 + this.showcaseTimeSec * 0.16;
          const ax = Math.cos(ang) * (a.orbitRadius + 160);
          const az = a.orbitCenterZ + Math.sin(ang) * (a.orbitRadius + 160);
          const ay = Math.max(a.targetAlt, this.sampleObstacleFloor(ax, az) + 145);
          const adx = -Math.sin(ang);
          const adz = Math.cos(ang);
          const ayaw = Math.atan2(-adx, -adz);
          a.entity.position.x = ax;
          a.entity.position.y = ay;
          a.entity.position.z = az;
          a.entity.velocity.x = adx * 165;
          a.entity.velocity.y = 0;
          a.entity.velocity.z = adz * 165;
          a.entity.orientation.x = 0;
          a.entity.orientation.y = Math.sin(ayaw * 0.5);
          a.entity.orientation.z = 0;
          a.entity.orientation.w = Math.cos(ayaw * 0.5);
          a.entity.vfx.afterburner = true;
        }
      }
      this.missiles.length = 0;
      this.tracers.length = 0;
      this.pendingEvents.length = 0;
      this.pendingScoreEvents.length = 0;
      this.tick += 1;
      this.simTimeSec += clampedDt;
      this.lastProcessedInputSeq = input.seq;
      return;
    }

    if (!this.player.alive) {
      this.crashTimerSec += clampedDt;
      this.activeWarnings = [];
      this.tick += 1;
      this.simTimeSec += clampedDt;
      return;
    }
    this.airborneSec += clampedDt;
    if (this.bossBannerTimerSec > 0) this.bossBannerTimerSec = Math.max(0, this.bossBannerTimerSec - clampedDt);
    if (this.checkpointBannerTimerSec > 0) this.checkpointBannerTimerSec = Math.max(0, this.checkpointBannerTimerSec - clampedDt);

    if (this.careerLevel && !this.missionComplete) {
      if (this.departureActive) {
        const surf = this.departureSurface ?? {
          kind: 'runway' as const, centerX: 0, centerZ: 570, startX: 0, startZ: 720, deckY: 108.6, lengthMeters: 380, widthMeters: 58,
        };
        const deckEndZ = surf.centerZ - surf.lengthMeters * 0.5;
        const gearOffsetY = 2.4;
        const thr = clamp(input.throttle, 0, 1);
        this.player.throttle = thr;
        this.player.stallActive = false;

        if (!this.departureLiftoff) {
          // True stationary start: zero ground speed until player applies throttle!
          if (thr > 0.05 || input.afterburner) {
            const baseAccel = surf.kind === 'carrier' ? 28 : 22;
            const accel = baseAccel * (0.35 + thr * 0.85 + (input.afterburner ? 0.35 : 0));
            this.departureSpeedMps = Math.min(118, this.departureSpeedMps + accel * clampedDt);
            this.departureTimerSec += clampedDt;
          } else {
            this.departureSpeedMps = Math.max(0, this.departureSpeedMps - 18 * clampedDt);
          }

          const spd = this.departureSpeedMps;
          const steer = spd > 12 ? clamp(input.yaw, -1, 1) : 0;
          const maxLatOffset = surf.kind === 'carrier' ? 14 : 20;
          this.player.velocity.x = -steer * Math.min(10, spd * 0.14);
          this.player.velocity.y = 0;
          this.player.velocity.z = -spd;
          this.player.position.x = clamp(this.player.position.x + this.player.velocity.x * clampedDt, surf.startX - maxLatOffset, surf.startX + maxLatOffset);
          this.player.position.y = surf.deckY + gearOffsetY;
          this.player.position.z = Math.max(deckEndZ + 8, this.player.position.z - spd * clampedDt);

          const noseUp = spd > 52 ? clamp(((spd - 52) / 36) * 0.09 + Math.max(0, input.pitch) * 0.08, 0, 0.18) : 0;
          this.player.orientation.x = Math.sin(noseUp * 0.5);
          this.player.orientation.y = 0;
          this.player.orientation.z = 0;
          this.player.orientation.w = Math.cos(noseUp * 0.5);

          // Smooth liftoff once past V1 speed & player pulls up (or auto-rotate safeguard at deck end).
          const nearEnd = this.player.position.z <= deckEndZ + 38;
          if ((spd >= 68 && input.pitch > 0.15) || (spd >= 42 && nearEnd) || (spd >= 98 && input.pitch >= 0)) {
            this.departureLiftoff = true;
            this.departureSpeedMps = Math.max(spd, 86);
          }
        } else {
          this.departureTimerSec += clampedDt;
          this.departureSpeedMps = Math.min(235, this.departureSpeedMps + (10 + thr * 18 + (input.afterburner ? 8 : 0)) * clampedDt);
          const spd = this.departureSpeedMps;
          const climb = Math.max(0.32, input.pitch * 0.85 + 0.42);
          const steer = clamp(input.yaw, -1, 1);
          this.player.velocity.x = -steer * 48;
          this.player.velocity.y = Math.max(12, climb * 34);
          this.player.velocity.z = -spd;
          this.player.position.x += this.player.velocity.x * clampedDt;
          this.player.position.y += this.player.velocity.y * clampedDt;
          this.player.position.z += this.player.velocity.z * clampedDt;
          const pitchRad = clamp(0.14 + input.pitch * 0.20, 0.08, 0.34);
          const bankRad = steer * 0.26;
          const cp = Math.cos(pitchRad * 0.5); const sp = Math.sin(pitchRad * 0.5);
          const cr = Math.cos(bankRad * 0.5); const sr = Math.sin(bankRad * 0.5);
          const qx = sp * cr; const qy = sp * sr * 0.35; const qz = cp * sr; const qw = cp * cr;
          const qLen = Math.hypot(qx, qy, qz, qw) || 1;
          this.player.orientation.x = qx / qLen;
          this.player.orientation.y = qy / qLen;
          this.player.orientation.z = qz / qLen;
          this.player.orientation.w = qw / qLen;

          const floorNow = Math.max(this.waterLevelMeters ?? -999, this.terrainHeightAt(this.player.position.x, this.player.position.z));
          const aglNow = Math.max(0, this.player.position.y - floorNow);
          if ((aglNow >= 52 && this.player.position.z <= surf.centerZ - surf.lengthMeters * 0.85) || this.departureTimerSec >= this.departureDurationSec) {
            this.departureActive = false;
            this.player.position.y = Math.max(this.player.position.y, floorNow + 58);
          }
        }

        const depSpeed = vec3Length(this.player.velocity.x, this.player.velocity.y, this.player.velocity.z);
        const surfUnder = this.departureLiftoff
          ? Math.max(this.waterLevelMeters ?? -999, this.terrainHeightAt(this.player.position.x, this.player.position.z))
          : surf.deckY + gearOffsetY;
        this.player.aglMeters = Math.max(0, this.player.position.y - surfUnder);
        this.player.vfx.mach = depSpeed / 340.29;
        this.player.vfx.afterburner = depSpeed > 4 && (input.afterburner || thr >= 0.85);
        this.player.vfx.shockDiamondIntensity = depSpeed < 2 ? 0 : (this.player.vfx.afterburner ? 0.72 : clamp(thr * 0.45, 0, 0.45));
        this.tick += 1;
        this.simTimeSec += clampedDt;
        this.lastProcessedInputSeq = input.seq;
        return;
      }
      if (this.timeRemainingSec !== null) {
        this.timeRemainingSec = Math.max(0, this.timeRemainingSec - clampedDt);
        if (this.timeRemainingSec <= 0) {
          this.triggerPlayerCrash('TIME EXPIRED');
          this.tick += 1;
          this.simTimeSec += clampedDt;
          return;
        }
      }
      if (this.careerLevel.difficulty.enduranceSec !== null) {
        this.enduranceElapsedSec += clampedDt;
      }
      if (this.careerLevel.difficulty.windStrength > 0) {
        const gust = Math.sin(this.simTimeSec * 0.72) * this.careerLevel.difficulty.windStrength * 14;
        this.player.velocity.x += gust * clampedDt;
      }
    }

    // Smooth auto-reloading timers driving curved HUD ammo gauges.
    if (this.ammoMissiles < this.maxAmmoMissiles) {
      this.aimRechargeSec -= clampedDt;
      this.aimReloadRatio = clamp(1 - this.aimRechargeSec / 5.0, 0, 1);
      if (this.aimRechargeSec <= 0) {
        this.ammoMissiles += 1;
        this.aimRechargeSec = this.ammoMissiles < this.maxAmmoMissiles ? 5.0 : 0;
      }
    } else {
      this.aimReloadRatio = 1;
    }
    if (this.ammoAgm < this.maxAmmoAgm) {
      this.agmRechargeSec -= clampedDt;
      this.agmReloadRatio = clamp(1 - this.agmRechargeSec / 8.5, 0, 1);
      if (this.agmRechargeSec <= 0) {
        this.ammoAgm += 1;
        this.agmRechargeSec = this.ammoAgm < this.maxAmmoAgm ? 8.5 : 0;
      }
    } else {
      this.agmReloadRatio = 1;
    }
    if (this.ammoFlares < this.maxAmmoFlares) {
      this.flareRechargeSec -= clampedDt;
      this.flareReloadRatio = clamp(1 - this.flareRechargeSec / 7.0, 0, 1);
      if (this.flareRechargeSec <= 0) {
        this.ammoFlares += 1;
        this.flareRechargeSec = this.ammoFlares < this.maxAmmoFlares ? 7.0 : 0;
      }
    } else {
      this.flareReloadRatio = 1;
    }
    this.cannonRechargeDelaySec = Math.max(0, this.cannonRechargeDelaySec - clampedDt);
    if (this.cannonRechargeDelaySec <= 0 && this.ammoCannon < this.maxAmmoCannon) {
      this.ammoCannon = Math.min(this.maxAmmoCannon, this.ammoCannon + clampedDt * 35);
    }
    this.cannonReloadRatio = clamp(this.ammoCannon / Math.max(1, this.maxAmmoCannon), 0, 1);

    if (this.boostTimerSec > 0) {
      this.boostTimerSec -= clampedDt;
      quatRotateVec3Into(this.player.orientation, 0, 0, -1, _fwdTmp);
      this.player.velocity.x += _fwdTmp.x * 38 * clampedDt;
      this.player.velocity.y += _fwdTmp.y * 38 * clampedDt;
      this.player.velocity.z += _fwdTmp.z * 38 * clampedDt;
    }

    stepFighter6Dof(
      this.player,
      input,
      clampedDt,
      this.humidity,
      this.terrainHeightAt,
      undefined,
      {
        autoLevelRoll: this.flightAssist === 'auto-level',
        waterLevelMeters: this.waterLevelMeters,
        engineMult: this.engineMult,
        turnMult: this.turnMult,
      },
    );
    if (this.player.gLoad > this.maxGLoad) this.maxGLoad = this.player.gLoad;
    if (this.player.vfx.mach > this.maxMach) this.maxMach = this.player.vfx.mach;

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

    // ---------- REAL CRASH & COLLISION DETECTION (ZERO INVISIBLE GROUND PILLOW!) ----------
    const waterY = this.waterLevelMeters ?? -999;
    const terrainY = this.terrainHeightAt(this.player.position.x, this.player.position.z);
    const surfaceY = Math.max(terrainY, waterY);
    if (this.player.position.y <= surfaceY + 2.5) {
      const hitWater = waterY > terrainY - 0.5 && this.waterLevelMeters !== null;
      this.player.position.y = surfaceY + 1.5;
      this.triggerPlayerCrash(hitWater ? 'OCEAN SPLASHDOWN' : 'TERRAIN IMPACT');
      this.tick += 1;
      this.simTimeSec += clampedDt;
      return;
    }
    for (const gt of this.groundTargets) {
      if (!gt.alive) continue;
      if (gt.kind === 'carrier') {
        const dx = this.player.position.x - gt.position[0];
        const dz = this.player.position.z - gt.position[2];
        const c = Math.cos(gt.headingRad); const s = Math.sin(gt.headingRad);
        const lx = dx * c - dz * s;
        const lz = dx * s + dz * c;
        if (Math.abs(lx) < 34 && Math.abs(lz) < 114 && this.player.position.y < gt.position[1] + 24) {
          this.damageGroundTarget(gt, 65);
          this.triggerPlayerCrash('NAVAL COLLISION');
          return;
        }
      } else if (gt.kind === 'destroyer') {
        const dx = this.player.position.x - gt.position[0];
        const dz = this.player.position.z - gt.position[2];
        if (dx * dx + dz * dz < 32 * 32 && this.player.position.y < gt.position[1] + 25) {
          this.damageGroundTarget(gt, 65);
          this.triggerPlayerCrash('NAVAL COLLISION');
          return;
        }
      } else if (gt.kind === 'oilrig') {
        const dx = this.player.position.x - gt.position[0];
        const dz = this.player.position.z - gt.position[2];
        if (dx * dx + dz * dz < 36 * 36 && this.player.position.y < gt.position[1] + 76) {
          this.damageGroundTarget(gt, 65);
          this.triggerPlayerCrash('NAVAL COLLISION');
          return;
        }
      }
    }
    for (const a of this.aiAgents) {
      if (!a.entity.alive) continue;
      const d = vec3Length(
        this.player.position.x - a.entity.position.x,
        this.player.position.y - a.entity.position.y,
        this.player.position.z - a.entity.position.z,
      );
      if (d < 13.5) {
        this.destroyAiAgent(a);
        this.triggerPlayerCrash('MID-AIR COLLISION');
        return;
      }
    }

    // GPWS Ground-Proximity & Forward Terrain Look-Ahead!
    quatRotateVec3Into(this.player.orientation, 0, 0, -1, _fwdTmp);
    const ahead1 = Math.max(this.terrainHeightAt(this.player.position.x + _fwdTmp.x * 300, this.player.position.z + _fwdTmp.z * 300), waterY);
    const ahead2 = Math.max(this.terrainHeightAt(this.player.position.x + _fwdTmp.x * 620, this.player.position.z + _fwdTmp.z * 620), waterY);
    const forwardTerrainHit = this.player.position.y < ahead1 + 22 || (this.player.position.y < ahead2 + 12 && _fwdTmp.y < 0.08);
    this.pullUpWarning = this.player.timeToImpactSec < 4.2 || (this.player.aglMeters < 82 && this.player.velocity.y < -12);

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
        this.creditsEarned += 75;
        this.pendingScoreEvents.push({
          kind: 'gate',
          targetKind: 'sky-gate',
          combo: this.combo,
          basePoints: 150,
          simTimeSec: this.simTimeSec,
        });
        this.boostTimerSec = 1.6;
        this.ammoMissiles = Math.min(this.maxAmmoMissiles, this.ammoMissiles + 1);
        if (this.careerLevel && this.careerLevel.difficulty.checkpointGates.includes(g.order + 1)) {
          this.player.health = Math.min(100, this.player.health + 20);
          this.ammoFlares = Math.min(this.maxAmmoFlares, this.ammoFlares + 1);
          this.ammoCannon = Math.min(this.maxAmmoCannon, this.ammoCannon + 30);
          this.checkpointBannerText = '✓ CHECKPOINT SAVED · +20% HULL & AMMO';
          this.checkpointBannerTimerSec = 2.6;
        }
        this.pendingEvents.push({ kind: 'gate-pass', position: g.position, intensity: 1 });
      }
    }
    if (this.gates.length > 0 && this.gates.every((g) => g.cleared)) {
      if (this.careerLevel) {
        this.checkMissionComplete();
      } else {
        this.wave += 1;
        if (this.sortie === 'sunset-canyon' && this.groundTargets.every((gt) => !gt.alive)) {
          this.checkMissionComplete();
        } else {
          for (const g of this.gates) g.cleared = false;
        }
      }
    }

    // Move warships across the sea basin, advance sinking animations, & fire naval AA flak.
    for (const gt of this.groundTargets) {
      if (!gt.alive && !gt.sunkRemoved && (gt.kind === 'carrier' || gt.kind === 'destroyer' || gt.kind === 'oilrig')) {
        const nextSink = Math.min(1, (gt.sinkProgress ?? 0) + clampedDt / WATER_SINK_DURATION_SEC);
        gt.sinkProgress = nextSink;
        if (gt.sinkTiltDir === undefined) {
          gt.sinkTiltDir = (gt.id.charCodeAt(gt.id.length - 1) % 2 === 0) ? 1 : -1;
        }
        const puffT = (this.sinkPuffTimers.get(gt.id) ?? 0) - clampedDt;
        if (puffT <= 0 && nextSink < 0.88) {
          this.sinkPuffTimers.set(gt.id, WATER_SINK_PUFF_INTERVAL_SEC);
          this.pendingEvents.push({
            kind: 'water-sink',
            position: [gt.position[0], gt.position[1] + 2, gt.position[2]],
            intensity: gt.kind === 'carrier' ? 1.6 : gt.kind === 'oilrig' ? 1.2 : 1.0,
          });
        } else {
          this.sinkPuffTimers.set(gt.id, puffT);
        }
        if (nextSink >= 1) {
          gt.sunkRemoved = true;
          gt.burning = false;
          this.sinkPuffTimers.delete(gt.id);
        }
        continue;
      }
      if (gt.alive && gt.speedMps > 0) {
        const fwdX = -Math.sin(gt.headingRad);
        const fwdZ = -Math.cos(gt.headingRad);
        gt.position[0] += fwdX * gt.speedMps * clampedDt;
        gt.position[2] += fwdZ * gt.speedMps * clampedDt;
        if (gt.kind === 'destroyer') gt.headingRad += 0.012 * clampedDt;
        if (Math.abs(gt.position[0]) > 1400) gt.headingRad = -gt.headingRad;
        if (Math.abs(gt.position[2] + 350) > 1300) gt.headingRad += Math.PI * 0.5;
      }
      if (gt.alive && (gt.kind === 'carrier' || gt.kind === 'destroyer' || gt.kind === 'oilrig')) {
        gt.aaCooldownSec -= clampedDt;
        const dx = this.player.position.x - gt.position[0];
        const dy = this.player.position.y - (gt.position[1] + 22);
        const dz = this.player.position.z - gt.position[2];
        const d = vec3Length(dx, dy, dz);
        if (gt.aaCooldownSec <= 0 && d < 1450 && d > 160) {
          gt.aaCooldownSec = (gt.kind === 'carrier' ? 2.8 : 4.2) + ((this.tick % 17) * 0.08);
          const inv = 1 / d;
          const flakSpd = 680;
          if (this.tracers.length > 72) this.tracers.shift();
          this.tracers.push({
            x: gt.position[0],
            y: gt.position[1] + 26,
            z: gt.position[2],
            vx: dx * inv * flakSpd,
            vy: dy * inv * flakSpd,
            vz: dz * inv * flakSpd,
            lifeSec: 2.0,
            fromPlayer: false,
          });
        }
      }
    }

    // Update AI bandits (active flight + intermittent fire against player).
    for (let i = 0; i < this.aiAgents.length; i++) {
      const a = this.aiAgents[i];
      if (!a) continue;
      if (!a.entity.alive) {
        if (this.missionId === 'm4-canyon-showdown' || this.careerLevel) continue;
        a.respawnTimerSec -= clampedDt;
        if (a.respawnTimerSec <= 0) {
          a.entity.alive = true;
          a.entity.health = 100;
          const ang = (i / Math.max(1, this.aiAgents.length)) * Math.PI * 2 + this.simTimeSec;
          const rx = Math.cos(ang) * a.orbitRadius;
          const rz = a.orbitCenterZ + Math.sin(ang) * a.orbitRadius;
          const ry = this.clearSpawnAltitude(rx, rz, a.targetAlt);
          a.entity.position.x = rx;
          a.entity.position.y = ry;
          a.entity.position.z = rz;
          a.prevPos.x = a.entity.position.x;
          a.prevPos.y = a.entity.position.y;
          a.prevPos.z = a.entity.position.z;
          a.prevQuat.x = a.entity.orientation.x;
          a.prevQuat.y = a.entity.orientation.y;
          a.prevQuat.z = a.entity.orientation.z;
          a.prevQuat.w = a.entity.orientation.w;
        }
        continue;
      }
      const dx = a.entity.position.x - a.orbitCenterX;
      const dz = a.entity.position.z - a.orbitCenterZ;
      const dist = Math.sqrt(dx * dx + dz * dz);

      // Multi-point forward + flanking terrain & structure avoidance sensing!
      quatRotateVec3Into(a.entity.orientation, 0, 0, -1, _fwdTmp);
      quatRotateVec3Into(a.entity.orientation, 1, 0, 0, _rightTmp);
      const ax = a.entity.position.x;
      const az = a.entity.position.z;
      const curFloor = this.sampleObstacleFloor(ax, az);
      const f1 = this.sampleObstacleFloor(ax + _fwdTmp.x * 140, az + _fwdTmp.z * 140);
      const f2 = this.sampleObstacleFloor(ax + _fwdTmp.x * 290, az + _fwdTmp.z * 290);
      const f3 = this.sampleObstacleFloor(ax + _fwdTmp.x * 480, az + _fwdTmp.z * 480);
      const f4 = this.sampleObstacleFloor(ax + _fwdTmp.x * 700, az + _fwdTmp.z * 700);
      const maxAheadFloor = Math.max(curFloor, f1, f2, f3, f4);
      const leftFloor = this.sampleObstacleFloor(
        ax + (_fwdTmp.x * 0.8 - _rightTmp.x * 0.6) * 320,
        az + (_fwdTmp.z * 0.8 - _rightTmp.z * 0.6) * 320,
      );
      const rightFloor = this.sampleObstacleFloor(
        ax + (_fwdTmp.x * 0.8 + _rightTmp.x * 0.6) * 320,
        az + (_fwdTmp.z * 0.8 + _rightTmp.z * 0.6) * 320,
      );
      const safeFloor = maxAheadFloor + 115;
      const targetY = Math.max(a.targetAlt, safeFloor);
      const obstacleAhead = Math.max(f1, f2, f3) + 85 > a.entity.position.y;
      const basePitch = (targetY - a.entity.position.y) * 0.018 + Math.sin(this.simTimeSec * 0.6 + i) * 0.08;
      const pitchCmd = clamp(obstacleAhead ? Math.max(basePitch, 0.72) : basePitch, -0.40, 0.92);
      let yawCmd = dist > a.orbitRadius * 1.12 ? 0.36 : 0.18;
      let rollCmd = dist > a.orbitRadius * 1.05 ? 0.42 : 0.24;
      if (obstacleAhead) {
        const evadeLeft = leftFloor <= rightFloor;
        yawCmd = evadeLeft ? 0.78 : -0.78;
        rollCmd = evadeLeft ? -0.68 : 0.68;
      }

      const prevAx = a.entity.position.x;
      const prevAz = a.entity.position.z;
      stepFighter6Dof(
        a.entity,
        {
          seq: this.tick,
          pitch: pitchCmd,
          roll: rollCmd,
          yaw: yawCmd,
          throttle: obstacleAhead ? 0.96 : 0.9,
          afterburner: obstacleAhead || i === 0 || Math.sin(this.simTimeSec * 0.45 + i) > 0.2,
        },
        clampedDt,
        this.humidity,
        this.terrainHeightAt,
        undefined,
        { autoLevelRoll: true, waterLevelMeters: this.waterLevelMeters },
      );

      // Swept hard anti-penetration guardrail so fast AI jets can NEVER slice through ridges or structures!
      let minRequiredY = this.sampleObstacleFloor(a.entity.position.x, a.entity.position.z) + 34;
      for (const sFrac of [0.25, 0.5, 0.75]) {
        const sx = prevAx + (a.entity.position.x - prevAx) * sFrac;
        const sz = prevAz + (a.entity.position.z - prevAz) * sFrac;
        minRequiredY = Math.max(minRequiredY, this.sampleObstacleFloor(sx, sz) + 32);
      }
      if (a.entity.position.y < minRequiredY) {
        a.entity.position.y = minRequiredY + 4;
        if (a.entity.velocity.y < 28) a.entity.velocity.y = 28;
        a.entity.aglMeters = Math.max(34, a.entity.aglMeters);
        // Pitch nose smoothly upward while keeping quaternion unit length.
        const climbRad = 0.26;
        const cx = Math.sin(climbRad * 0.5);
        const cw = Math.cos(climbRad * 0.5);
        const q = a.entity.orientation;
        const nx = q.w * cx + q.x * cw;
        const ny = q.y * cw + q.z * cx;
        const nz = q.z * cw - q.y * cx;
        const nw = q.w * cw - q.x * cx;
        const qLen = Math.hypot(nx, ny, nz, nw) || 1;
        q.x = nx / qLen; q.y = ny / qLen; q.z = nz / qLen; q.w = nw / qLen;
      }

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
        this.missiles.push({
          entity: m,
          prevPos: { ...m.position },
          prevQuat: { ...m.orientation },
          prevVel: { ...m.velocity },
          lifeSec: 3.4,
          targetId: 'player-1',
          fromPlayer: false,
          isAgm: false,
        });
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
      if (!b.fromPlayer) {
        const pd = vec3Length(b.x - this.player.position.x, b.y - this.player.position.y, b.z - this.player.position.z);
        if (pd < 24) {
          this.player.health = Math.max(0, this.player.health - 10 / this.armorMult);
          this.playerHitTimerSec = 1.6;
          this.pendingEvents.push({
            kind: 'player-hit',
            position: [this.player.position.x, this.player.position.y, this.player.position.z],
            intensity: 0.75,
          });
          this.tracers.splice(i, 1);
          if (this.player.health <= 0) {
            this.triggerPlayerCrash('SHOT DOWN');
            return;
          }
        }
        continue;
      }
      let hit = false;
      for (const a of this.aiAgents) {
        if (!a.entity.alive) continue;
        const d = vec3Length(b.x - a.entity.position.x, b.y - a.entity.position.y, b.z - a.entity.position.z);
        if (d < 28) {
          a.entity.health -= 34 * this.weaponDmgMult;
          this.shotsHitCount += 1;
          this.hitMarkerTimerSec = 0.22;
          this.pendingEvents.push({ kind: 'hit', position: [b.x, b.y, b.z], intensity: 0.7 });
          if (a.entity.id === 'boss-lead') this.updateBossPhase(a.entity.health);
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
          const d = vec3Length(b.x - gt.position[0], b.y - (gt.position[1] + 12), b.z - gt.position[2]);
          if (d < gt.hitRadiusMeters) {
            this.shotsHitCount += 1;
            this.damageGroundTarget(gt, 24 * this.weaponDmgMult);
            this.hitMarkerTimerSec = 0.22;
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
        const hitDist = hitGnd ? hitGnd.hitRadiusMeters + 16 : 38;
        if (d < hitDist) {
          if (hitAi) {
            this.shotsHitCount += 1;
            if (hitAi.entity.id === 'boss-lead') {
              hitAi.entity.health -= 95 * this.weaponDmgMult;
              this.updateBossPhase(hitAi.entity.health);
              this.hitMarkerTimerSec = 0.32;
              this.pendingEvents.push({ kind: 'hit', position: [hitAi.entity.position.x, hitAi.entity.position.y, hitAi.entity.position.z], intensity: 1.0 });
              if (hitAi.entity.health <= 0) this.destroyAiAgent(hitAi);
            } else {
              this.destroyAiAgent(hitAi);
            }
          } else if (hitGnd) {
            this.shotsHitCount += 1;
            const dmg = (m.isAgm ? 135 : 65) * this.weaponDmgMult;
            this.damageGroundTarget(hitGnd, dmg);
            this.hitMarkerTimerSec = 0.32;
          } else if (m.targetId === 'player-1') {
            this.player.health = Math.max(0, this.player.health - 28 / this.armorMult);
            this.playerHitTimerSec = 1.8;
            this.screenShake = Math.min(1, this.screenShake + 0.7);
            this.pendingEvents.push({
              kind: 'player-hit',
              position: [this.player.position.x, this.player.position.y, this.player.position.z],
              intensity: 1,
            });
            if (this.player.health <= 0) {
              this.missiles.splice(i, 1);
              this.triggerPlayerCrash('SHOT DOWN');
              return;
            }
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

    // Rebuild priority-ordered cockpit voice warning stack!
    const warnings: ActiveWarning[] = [];
    if (this.pullUpWarning) warnings.push({ code: 'PULL_UP', label: 'PULL UP', priority: 1 });
    if (forwardTerrainHit && !this.pullUpWarning) warnings.push({ code: 'TERRAIN', label: 'TERRAIN', priority: 1 });
    if (this.player.overGActive) warnings.push({ code: 'OVER_G', label: `OVER-G (${this.player.gLoad.toFixed(1)}G)`, priority: 1 });
    if (this.player.health <= 25) warnings.push({ code: 'CRITICAL_HP', label: 'CRITICAL DAMAGE', priority: 1 });
    if (this.incomingWarning) warnings.push({ code: 'MISSILE', label: 'MISSILE — FLARES [X]', priority: 2 });
    if (this.player.overspeedActive) warnings.push({ code: 'OVERSPEED', label: 'OVERSPEED', priority: 2 });
    if (this.player.fuel < 20) warnings.push({ code: 'BINGO_FUEL', label: 'BINGO FUEL', priority: 2 });
    warnings.sort((a, b) => a.priority - b.priority);
    this.activeWarnings = warnings;

    this.checkMissionComplete();
    this.tick += 1;
    this.simTimeSec += clampedDt;
    this.lastProcessedInputSeq = input.seq;
    this.timeOfDayHours = (this.timeOfDayHours + clampedDt * (24 / 7200)) % 24;
  }

  private triggerPlayerCrash(reason: CrashReason): void {
    if (!this.player.alive) return;
    this.player.alive = false;
    this.player.health = 0;
    this.player.velocity.x = 0;
    this.player.velocity.y = 0;
    this.player.velocity.z = 0;
    this.crashReason = reason;
    this.crashTimerSec = 0;
    this.crashPos = [this.player.position.x, this.player.position.y, this.player.position.z];
    this.prevPlayerPos.x = this.player.position.x;
    this.prevPlayerPos.y = this.player.position.y;
    this.prevPlayerPos.z = this.player.position.z;
    this.prevPlayerQuat.x = this.player.orientation.x;
    this.prevPlayerQuat.y = this.player.orientation.y;
    this.prevPlayerQuat.z = this.player.orientation.z;
    this.prevPlayerQuat.w = this.player.orientation.w;
    this.prevPlayerVel.x = 0;
    this.prevPlayerVel.y = 0;
    this.prevPlayerVel.z = 0;
    this.activeWarnings = [];
    this.incomingWarning = false;
    this.pullUpWarning = false;
    this.screenShake = 1.0;
    this.pendingEvents.push({
      kind: reason === 'OCEAN SPLASHDOWN' ? 'splashdown' : 'crash',
      position: this.crashPos,
      intensity: 2.6,
    });
  }

  private damageGroundTarget(gt: GroundTarget, damage: number): void {
    gt.health -= damage;
    if (gt.health < gt.maxHealth * 0.65) gt.burning = true;
    if (gt.health <= 0) {
      gt.health = 0;
      gt.alive = false;
      gt.burning = true;
      this.hits += 1;
      this.combo = Math.min(8, this.combo + 1);
      this.comboTimerSec = 9;
      const isShip = gt.kind === 'carrier' || gt.kind === 'destroyer' || gt.kind === 'oilrig';
      const pts = gt.kind === 'carrier' ? 1200 : gt.kind === 'destroyer' ? 600 : 350;
      const creds = gt.kind === 'carrier' ? 800 : gt.kind === 'destroyer' ? 400 : 200;
      this.score += pts * this.combo;
      this.creditsEarned += creds;
      this.pendingScoreEvents.push({
        kind: 'surface-strike',
        targetKind: gt.kind,
        combo: this.combo,
        basePoints: pts,
        simTimeSec: this.simTimeSec,
      });
      this.screenShake = Math.min(1, this.screenShake + (isShip ? 0.55 : 0.35));
      if (gt.kind === 'carrier') this.killCamTimerSec = 0.85;
      this.pendingEvents.push({
        kind: isShip ? 'ship-explosion' : 'explosion',
        position: [gt.position[0], gt.position[1] + (isShip ? 18 : 4), gt.position[2]],
        intensity: gt.kind === 'carrier' ? 2.4 : isShip ? 1.85 : 1.4,
      });
    } else {
      this.pendingEvents.push({
        kind: 'hit',
        position: [gt.position[0], gt.position[1] + 12, gt.position[2]],
        intensity: 0.85,
      });
    }
  }

  private updateBossPhase(curHp: number): void {
    const boss = this.careerLevel?.boss;
    if (!boss) return;
    this.bossHealth = Math.max(0, curHp);
    const ratio = clamp(this.bossHealth / Math.max(1, boss.maxHealth), 0, 1);
    const computedPhase = Math.min(boss.phaseCount, Math.floor((1 - ratio) * boss.phaseCount) + 1);
    if (computedPhase > this.bossPhaseIndex && this.bossHealth > 0) {
      this.bossPhaseIndex = computedPhase;
      const pName = boss.phaseNames[computedPhase - 1] ?? `Phase ${computedPhase}`;
      this.bossBannerText = `${boss.code} ${boss.name} — PHASE ${computedPhase}/${boss.phaseCount}: ${pName.toUpperCase()}`;
      this.bossBannerTimerSec = 3.2;
      this.screenShake = Math.min(1, this.screenShake + 0.35);
      const lead = this.aiAgents.find((a) => a.entity.id === 'boss-lead');
      if (lead) lead.fireCooldownSec = Math.min(lead.fireCooldownSec, 2.2);
    }
  }

  private destroyAiAgent(a: AiAgentSlot): void {
    a.entity.alive = false;
    a.entity.health = 0;
    a.respawnTimerSec = 5.0;
    if (a.entity.id === 'boss-lead') {
      this.bossHealth = 0;
    } else if (this.careerLevel) {
      this.careerKillsCount += 1;
    }
    this.hits += 1;
    this.combo = Math.min(8, this.combo + 1);
    this.comboTimerSec = 9;
    this.score += (a.entity.id === 'boss-lead' ? 1500 : 250) * this.combo;
    this.creditsEarned += a.entity.id === 'boss-lead' ? 500 : 150;
    this.pendingScoreEvents.push({
      kind: 'kill',
      targetKind: a.entity.kind,
      combo: this.combo,
      basePoints: a.entity.id === 'boss-lead' ? 1500 : 250,
      simTimeSec: this.simTimeSec,
    });
    this.hitMarkerTimerSec = 0.35;
    this.screenShake = Math.min(1, this.screenShake + 0.35);
    this.pendingEvents.push({
      kind: 'explosion',
      position: [a.entity.position.x, a.entity.position.y, a.entity.position.z],
      intensity: a.entity.id === 'boss-lead' ? 2.2 : 1.35,
    });
    if (this.missionId === 'm4-canyon-showdown' || this.careerLevel) {
      this.checkMissionComplete();
    }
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

  private syncPrevGroundTargets(): void {
    this.prevGroundPos.length = this.groundTargets.length;
    this.prevGroundHeading.length = this.groundTargets.length;
    this.renderGroundTargets.length = this.groundTargets.length;
    for (let i = 0; i < this.groundTargets.length; i++) {
      const gt = this.groundTargets[i]!;
      this.prevGroundPos[i] = [gt.position[0], gt.position[1], gt.position[2]];
      this.prevGroundHeading[i] = gt.headingRad;
      this.renderGroundTargets[i] = { ...gt, position: [gt.position[0], gt.position[1], gt.position[2]] };
    }
  }

  private syncPrevAll(): void {
    this.prevSimTimeSec = this.simTimeSec;
    this.prevPlayerPos.x = this.player.position.x;
    this.prevPlayerPos.y = this.player.position.y;
    this.prevPlayerPos.z = this.player.position.z;
    this.prevPlayerQuat.x = this.player.orientation.x;
    this.prevPlayerQuat.y = this.player.orientation.y;
    this.prevPlayerQuat.z = this.player.orientation.z;
    this.prevPlayerQuat.w = this.player.orientation.w;
    this.prevPlayerVel.x = this.player.velocity.x;
    this.prevPlayerVel.y = this.player.velocity.y;
    this.prevPlayerVel.z = this.player.velocity.z;
    for (const a of this.aiAgents) {
      a.prevPos.x = a.entity.position.x; a.prevPos.y = a.entity.position.y; a.prevPos.z = a.entity.position.z;
      a.prevQuat.x = a.entity.orientation.x; a.prevQuat.y = a.entity.orientation.y; a.prevQuat.z = a.entity.orientation.z; a.prevQuat.w = a.entity.orientation.w;
      a.prevVel.x = a.entity.velocity.x; a.prevVel.y = a.entity.velocity.y; a.prevVel.z = a.entity.velocity.z;
    }
    for (const m of this.missiles) {
      m.prevPos.x = m.entity.position.x; m.prevPos.y = m.entity.position.y; m.prevPos.z = m.entity.position.z;
      m.prevQuat.x = m.entity.orientation.x; m.prevQuat.y = m.entity.orientation.y; m.prevQuat.z = m.entity.orientation.z; m.prevQuat.w = m.entity.orientation.w;
      m.prevVel.x = m.entity.velocity.x; m.prevVel.y = m.entity.velocity.y; m.prevVel.z = m.entity.velocity.z;
    }
    this.syncPrevGroundTargets();
  }

  private capturePrevRenderState(): void {
    this.prevSimTimeSec = this.simTimeSec;
    this.prevPlayerPos.x = this.player.position.x;
    this.prevPlayerPos.y = this.player.position.y;
    this.prevPlayerPos.z = this.player.position.z;
    this.prevPlayerQuat.x = this.player.orientation.x;
    this.prevPlayerQuat.y = this.player.orientation.y;
    this.prevPlayerQuat.z = this.player.orientation.z;
    this.prevPlayerQuat.w = this.player.orientation.w;
    this.prevPlayerVel.x = this.player.velocity.x;
    this.prevPlayerVel.y = this.player.velocity.y;
    this.prevPlayerVel.z = this.player.velocity.z;
    for (const a of this.aiAgents) {
      a.prevPos.x = a.entity.position.x; a.prevPos.y = a.entity.position.y; a.prevPos.z = a.entity.position.z;
      a.prevQuat.x = a.entity.orientation.x; a.prevQuat.y = a.entity.orientation.y; a.prevQuat.z = a.entity.orientation.z; a.prevQuat.w = a.entity.orientation.w;
      a.prevVel.x = a.entity.velocity.x; a.prevVel.y = a.entity.velocity.y; a.prevVel.z = a.entity.velocity.z;
    }
    for (const m of this.missiles) {
      m.prevPos.x = m.entity.position.x; m.prevPos.y = m.entity.position.y; m.prevPos.z = m.entity.position.z;
      m.prevQuat.x = m.entity.orientation.x; m.prevQuat.y = m.entity.orientation.y; m.prevQuat.z = m.entity.orientation.z; m.prevQuat.w = m.entity.orientation.w;
      m.prevVel.x = m.entity.velocity.x; m.prevVel.y = m.entity.velocity.y; m.prevVel.z = m.entity.velocity.z;
    }
    for (let i = 0; i < this.groundTargets.length; i++) {
      const gt = this.groundTargets[i]!;
      const pg = this.prevGroundPos[i];
      if (pg) { pg[0] = gt.position[0]; pg[1] = gt.position[1]; pg[2] = gt.position[2]; }
      else this.prevGroundPos[i] = [gt.position[0], gt.position[1], gt.position[2]];
      this.prevGroundHeading[i] = gt.headingRad;
    }
  }

  /** Fractional progress [0, 1] between the previous and latest fixed simulation ticks. */
  public get interpolationAlpha(): number {
    return clamp(this.accumulatorSec / FIXED_DT_SEC, 0, 1);
  }

  private freezeInterpolatedEntity(
    e: MutableEntityState,
    prevPos: Readonly<MutableVec3>,
    prevQuat: Readonly<MutableQuat>,
    prevVel: Readonly<MutableVec3>,
    a: number,
  ): EntityState {
    quatSlerpInto(
      [prevQuat.x, prevQuat.y, prevQuat.z, prevQuat.w],
      [e.orientation.x, e.orientation.y, e.orientation.z, e.orientation.w],
      a,
      this._slerpTmp,
    );
    return {
      id: e.id,
      ownerId: e.ownerId,
      kind: e.kind,
      positionMeters: [
        prevPos.x + (e.position.x - prevPos.x) * a,
        prevPos.y + (e.position.y - prevPos.y) * a,
        prevPos.z + (e.position.z - prevPos.z) * a,
      ],
      velocityMps: [
        prevVel.x + (e.velocity.x - prevVel.x) * a,
        prevVel.y + (e.velocity.y - prevVel.y) * a,
        prevVel.z + (e.velocity.z - prevVel.z) * a,
      ],
      orientationQuat: [this._slerpTmp.x, this._slerpTmp.y, this._slerpTmp.z, this._slerpTmp.w],
      angularVelocityRadPerSec: [e.angularVelocity.x, e.angularVelocity.y, e.angularVelocity.z],
      throttle: e.throttle,
      health: e.health,
      alive: e.alive,
      vfx: { ...e.vfx },
    };
  }

  /**
   * Read-only interpolated view of the world for smooth high-refresh rendering without
   * altering deterministic fixed-timestep physics, netcode, or `createSnapshot()`.
   */
  public createRenderSnapshot(alpha: number, extraRemoteEntities?: readonly EntityState[]): StateSnapshot {
    const a = clamp(alpha, 0, 1);
    const entities: EntityState[] = [
      this.freezeInterpolatedEntity(this.player, this.prevPlayerPos, this.prevPlayerQuat, this.prevPlayerVel, a),
    ];
    if (extraRemoteEntities && extraRemoteEntities.length > 0) {
      for (const re of extraRemoteEntities) entities.push(re);
    } else {
      for (const slot of this.aiAgents) {
        if (slot.entity.alive) {
          entities.push(this.freezeInterpolatedEntity(slot.entity, slot.prevPos, slot.prevQuat, slot.prevVel, a));
        }
      }
    }
    for (const m of this.missiles) {
      entities.push(this.freezeInterpolatedEntity(m.entity, m.prevPos, m.prevQuat, m.prevVel, a));
    }
    return {
      schemaVersion: STATE_SNAPSHOT_SCHEMA_VERSION,
      id: `${this.id}:t${this.tick}`,
      seed: this.seed,
      mode: this.mode,
      shardId: this.shardId,
      tick: this.tick,
      simTimeSec: this.prevSimTimeSec + (this.simTimeSec - this.prevSimTimeSec) * a,
      fixedDtSec: FIXED_DT_SEC,
      lastProcessedInputSeq: this.lastProcessedInputSeq,
      terrainRevision: this.terrainRevision,
      wfcRevision: this.wfcRevision,
      atmosphere: this.getAtmosphere(),
      entities,
    };
  }

  /** Zero-allocation interpolated ground/naval target poses for smooth ship and wake rendering. */
  public getInterpolatedGroundTargets(alpha: number): readonly GroundTarget[] {
    const a = clamp(alpha, 0, 1);
    if (this.renderGroundTargets.length !== this.groundTargets.length) {
      this.syncPrevGroundTargets();
    }
    for (let i = 0; i < this.groundTargets.length; i++) {
      const gt = this.groundTargets[i]!;
      const pg = this.prevGroundPos[i] ?? gt.position;
      const ph = this.prevGroundHeading[i] ?? gt.headingRad;
      let dh = gt.headingRad - ph;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      const rg = this.renderGroundTargets[i]!;
      rg.position[0] = pg[0] + (gt.position[0] - pg[0]) * a;
      rg.position[1] = pg[1] + (gt.position[1] - pg[1]) * a;
      rg.position[2] = pg[2] + (gt.position[2] - pg[2]) * a;
      rg.headingRad = ph + dh * a;
      rg.health = gt.health;
      rg.alive = gt.alive;
      rg.burning = gt.burning;
      rg.smokeTimer = gt.smokeTimer;
      rg.aaCooldownSec = gt.aaCooldownSec;
      rg.sinkProgress = gt.sinkProgress ?? 0;
      rg.sinkTiltDir = gt.sinkTiltDir;
      rg.sunkRemoved = gt.sunkRemoved ?? false;
    }
    return this.renderGroundTargets;
  }

  /** Zero-allocation ballistic interpolation for cannon/flak tracers between fixed ticks. */
  public getInterpolatedTracers(alpha: number): readonly TracerBolt[] {
    const backSec = (1 - clamp(alpha, 0, 1)) * FIXED_DT_SEC;
    this.renderTracers.length = this.tracers.length;
    for (let i = 0; i < this.tracers.length; i++) {
      const tr = this.tracers[i]!;
      let rt = this.renderTracers[i];
      if (!rt) {
        rt = { x: tr.x, y: tr.y, z: tr.z, vx: tr.vx, vy: tr.vy, vz: tr.vz, lifeSec: tr.lifeSec, fromPlayer: tr.fromPlayer };
        this.renderTracers[i] = rt;
      }
      rt.x = tr.x - tr.vx * backSec;
      rt.y = tr.y - tr.vy * backSec;
      rt.z = tr.z - tr.vz * backSec;
      rt.vx = tr.vx;
      rt.vy = tr.vy;
      rt.vz = tr.vz;
      rt.lifeSec = tr.lifeSec;
      rt.fromPlayer = tr.fromPlayer;
    }
    return this.renderTracers;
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
