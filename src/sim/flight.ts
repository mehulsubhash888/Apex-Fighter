import type { EntityState, VfxState } from '../../shared/StateSnapshot';
import {
  clamp,
  quatIntegrateBodyOmega,
  quatNormalizeInPlace,
  quatRotateVec3Into,
  quatRotateVec3InverseInto,
  smoothstep,
  vec3Length,
  type MutableQuat,
  type MutableVec3,
} from '../math/quat';
import {
  DEFAULT_FIGHTER_SPEC,
  GRAVITY_MPS2,
  MAX_FIXED_DT_SEC,
  SEA_LEVEL_AIR_DENSITY,
  WORLD_FLOOR_MIN_METERS,
  sampleAtmosphere,
  type AirframeSpec,
} from './constants';

export interface PilotInput {
  readonly seq: number;
  /** [-1, 1]: positive climbs nose UP (+Y), negative dives nose DOWN (-Y). */
  readonly pitch: number;
  /** [-1, 1]: positive banks right wing down. */
  readonly roll: number;
  /** [-1, 1]: positive yaws nose left (RH +Y up). */
  readonly yaw: number;
  /** [0, 1] dry throttle target. */
  readonly throttle: number;
  readonly afterburner: boolean;
}

export interface MutableEntityState {
  id: string;
  ownerId: string;
  kind: EntityState['kind'];
  position: MutableVec3;
  velocity: MutableVec3;
  orientation: MutableQuat;
  angularVelocity: MutableVec3;
  throttle: number;
  health: number;
  alive: boolean;
  vfx: {
    wingtipVortexIntensity: number;
    shockDiamondIntensity: number;
    shockDiamondFrequency: number;
    afterburner: boolean;
    vaporConeIntensity: number;
    mach: number;
    angleOfAttackRad: number;
  };
}

const _velBody: MutableVec3 = { x: 0, y: 0, z: 0 };
const _forceWorld: MutableVec3 = { x: 0, y: 0, z: 0 };
const _forwardWorld: MutableVec3 = { x: 0, y: 0, z: -1 };
const _upWorld: MutableVec3 = { x: 0, y: 1, z: 0 };
const _rightWorld: MutableVec3 = { x: 1, y: 0, z: 0 };

const MIN_FLIGHT_SPEED_MPS = 145; // ~282 KTS energetic minimum (prevents dead 73 KTS stalls!)
const MAX_FLIGHT_SPEED_MPS = 560; // ~Mach 1.65 exhilarating supersonic cap

export function createInitialFighter(id: string, ownerId: string): MutableEntityState {
  return {
    id,
    ownerId,
    kind: 'jet',
    position: { x: 0, y: 310, z: 620 },
    velocity: { x: 0, y: 0, z: -285 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    throttle: 0.82,
    health: 100,
    alive: true,
    vfx: {
      wingtipVortexIntensity: 0.45,
      shockDiamondIntensity: 0.72,
      shockDiamondFrequency: 6.5,
      afterburner: true,
      vaporConeIntensity: 0,
      mach: 285 / 340.29,
      angleOfAttackRad: 0.04,
    },
  };
}

export function stepFighter6Dof(
  state: MutableEntityState,
  input: PilotInput,
  dtRaw: number,
  humidity: number,
  terrainHeightAt: (x: number, z: number) => number,
  spec: AirframeSpec = DEFAULT_FIGHTER_SPEC,
): void {
  if (!state.alive) return;
  const dt = clamp(dtRaw, 1e-5, MAX_FIXED_DT_SEC);

  let pitchCmd = clamp(input.pitch, -1, 1);
  const rollCmd = clamp(input.roll, -1, 1);
  const yawCmd = clamp(input.yaw, -1, 1);
  state.throttle = clamp(input.throttle, 0.25, 1);
  const afterburnerOn = input.afterburner && state.throttle > 0.55;

  // Soft fly-by-wire bank stabilization & terrain avoidance for crisp hackathon-grade handling.
  quatRotateVec3Into(state.orientation, 1, 0, 0, _rightWorld);
  quatRotateVec3Into(state.orientation, 0, 1, 0, _upWorld);
  quatRotateVec3Into(state.orientation, 0, 0, -1, _forwardWorld);

  const groundH = terrainHeightAt(state.position.x, state.position.z);
  const agl = state.position.y - groundH;
  if (agl < 65 && _forwardWorld.y < -0.15) {
    // Gentle automatic ground-collision recovery pull-up.
    pitchCmd = Math.max(pitchCmd, clamp((65 - agl) / 38, 0, 0.85));
  }

  let targetWx = pitchCmd * spec.pitchRateMaxRadPerSec * 0.92;
  let targetWy = yawCmd * spec.yawRateMaxRadPerSec * 1.45;
  let targetWz = -rollCmd * spec.rollRateMaxRadPerSec * 0.72;

  // Gentle auto-level roll when pilot releases roll controls (Ace-Combat style comfort!).
  if (Math.abs(rollCmd) < 0.02 && _upWorld.y > 0.25) {
    const rollError = Math.atan2(_rightWorld.y, _upWorld.y);
    targetWz += clamp(rollError * 1.65, -0.9, 0.9);
  }
  // Coordinated banked turn: banking right gently turns nose right!
  const bankYaw = clamp(-_rightWorld.y, -1, 1) * 0.72 * Math.max(0, _upWorld.y);
  targetWy += bankYaw;

  const blend = 1 - Math.exp(-(spec.angularDamping + 2.5) * dt);
  state.angularVelocity.x += (targetWx - state.angularVelocity.x) * blend;
  state.angularVelocity.y += (targetWy - state.angularVelocity.y) * blend;
  state.angularVelocity.z += (targetWz - state.angularVelocity.z) * blend;

  // Unit quaternion exact exponential-map integration (no Euler angles stored!).
  quatIntegrateBodyOmega(
    state.orientation,
    state.angularVelocity.x,
    state.angularVelocity.y,
    state.angularVelocity.z,
    dt,
  );
  quatNormalizeInPlace(state.orientation);

  // Re-evaluate forward/up after attitude integration.
  quatRotateVec3Into(state.orientation, 0, 0, -1, _forwardWorld);
  quatRotateVec3Into(state.orientation, 0, 1, 0, _upWorld);

  const atmo = sampleAtmosphere(state.position.y);
  const speed = vec3Length(state.velocity.x, state.velocity.y, state.velocity.z);
  const mach = speed / Math.max(atmo.speedOfSoundMps, 1);

  quatRotateVec3InverseInto(
    state.orientation,
    state.velocity.x,
    state.velocity.y,
    state.velocity.z,
    _velBody,
  );
  const fwdSpeed = Math.max(-_velBody.z, 1);
  const aoaRad = clamp(Math.atan2(-_velBody.y, fwdSpeed), -0.42, 0.42);

  // Energetic arcade-sim thrust curve targeting realistic cruise/AB speeds with ZERO dead stalls.
  const targetSpeed = afterburnerOn
    ? 330 + 215 * clamp((state.throttle - 0.55) / 0.45, 0, 1)
    : 165 + 175 * state.throttle;
  const speedAccel = (targetSpeed - speed) * (afterburnerOn ? 1.35 : 0.85) - _forwardWorld.y * GRAVITY_MPS2 * 1.15;
  const newSpeed = clamp(speed + speedAccel * dt, MIN_FLIGHT_SPEED_MPS, MAX_FLIGHT_SPEED_MPS);

  // Crisp directional velocity tracking with subtle slip/momentum feel.
  const align = 1 - Math.exp(-4.2 * dt);
  _forceWorld.x = _forwardWorld.x * newSpeed;
  _forceWorld.y = _forwardWorld.y * newSpeed;
  _forceWorld.z = _forwardWorld.z * newSpeed;
  state.velocity.x += (_forceWorld.x - state.velocity.x) * align;
  state.velocity.y += (_forceWorld.y - state.velocity.y) * align;
  state.velocity.z += (_forceWorld.z - state.velocity.z) * align;
  const vLen = Math.max(vec3Length(state.velocity.x, state.velocity.y, state.velocity.z), 1);
  const vScale = newSpeed / vLen;
  state.velocity.x *= vScale;
  state.velocity.y *= vScale;
  state.velocity.z *= vScale;

  state.position.x += state.velocity.x * dt;
  state.position.y += state.velocity.y * dt;
  state.position.z += state.velocity.z * dt;

  // Hard safety ceiling & floor clearance.
  const minClearance = groundH + WORLD_FLOOR_MIN_METERS + 12;
  if (state.position.y < minClearance) {
    state.position.y = minClearance;
    if (state.velocity.y < 0) state.velocity.y = 0;
  }
  if (state.position.y > 2200) {
    state.position.y = 2200;
    if (state.velocity.y > 0) state.velocity.y = 0;
  }

  // Cinematic aerodynamic VFX (always-subtle wingtip ribbons at cruise speed, bold on pull/bank!).
  const densityRatio = clamp(atmo.densityKgPerM3 / SEA_LEVEL_AIR_DENSITY, 0, 1.2);
  const gFactor = smoothstep(0.05, 0.35, Math.abs(aoaRad) + Math.abs(state.angularVelocity.x) * 0.25 + Math.abs(state.angularVelocity.z) * 0.14);
  const baseCruiseTrail = smoothstep(140, 260, newSpeed) * 0.34;
  state.vfx.wingtipVortexIntensity = clamp((baseCruiseTrail + gFactor * 0.68) * densityRatio, 0, 1);

  const abFactor = afterburnerOn ? clamp((state.throttle - 0.5) / 0.5, 0, 1) : 0;
  const nozzlePressureMod = clamp(1.12 - atmo.pressureRatio * 0.28 + mach * 0.22, 0.45, 1.6);
  state.vfx.afterburner = afterburnerOn;
  state.vfx.shockDiamondIntensity = afterburnerOn
    ? clamp((0.52 + 0.48 * abFactor) * nozzlePressureMod, 0, 1)
    : 0.18 * smoothstep(0.5, 1.0, state.throttle);
  state.vfx.shockDiamondFrequency = afterburnerOn ? 7.0 + mach * 2.2 : 4.5;

  const transonicBand = smoothstep(0.90, 0.99, mach) * (1 - smoothstep(1.01, 1.15, mach));
  const clampedHumidity = clamp(humidity, 0, 1);
  state.vfx.vaporConeIntensity = clamp(
    transonicBand * (0.30 + 0.70 * clampedHumidity) * (0.8 + 0.2 * gFactor),
    0,
    1,
  );
  state.vfx.mach = newSpeed / Math.max(atmo.speedOfSoundMps, 1);
  state.vfx.angleOfAttackRad = aoaRad;
}

export function freezeEntityState(entity: MutableEntityState): EntityState {
  const vfx: VfxState = {
    wingtipVortexIntensity: entity.vfx.wingtipVortexIntensity,
    shockDiamondIntensity: entity.vfx.shockDiamondIntensity,
    shockDiamondFrequency: entity.vfx.shockDiamondFrequency,
    afterburner: entity.vfx.afterburner,
    vaporConeIntensity: entity.vfx.vaporConeIntensity,
    mach: entity.vfx.mach,
    angleOfAttackRad: entity.vfx.angleOfAttackRad,
  };
  return {
    id: entity.id,
    ownerId: entity.ownerId,
    kind: entity.kind,
    positionMeters: [entity.position.x, entity.position.y, entity.position.z],
    velocityMps: [entity.velocity.x, entity.velocity.y, entity.velocity.z],
    orientationQuat: [entity.orientation.x, entity.orientation.y, entity.orientation.z, entity.orientation.w],
    angularVelocityRadPerSec: [entity.angularVelocity.x, entity.angularVelocity.y, entity.angularVelocity.z],
    throttle: entity.throttle,
    health: entity.health,
    alive: entity.alive,
    vfx,
  };
}
