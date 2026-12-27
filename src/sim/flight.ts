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
  /** Input sequence number for client prediction & server reconciliation. */
  readonly seq: number;
  /** [-1, 1]: positive pitches nose up. */
  readonly pitch: number;
  /** [-1, 1]: positive rolls right wing down. */
  readonly roll: number;
  /** [-1, 1]: positive yaws nose left (RH +Y up). */
  readonly yaw: number;
  /** [0, 1] dry throttle target. */
  readonly throttle: number;
  /** Afterburner engagement toggle. */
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

// Preallocated scratch vectors to keep stepFighter6Dof zero-allocation in hot loops.
const _velBody: MutableVec3 = { x: 0, y: 0, z: 0 };
const _forceWorld: MutableVec3 = { x: 0, y: 0, z: 0 };
const _forwardWorld: MutableVec3 = { x: 0, y: 0, z: -1 };
const _upWorld: MutableVec3 = { x: 0, y: 1, z: 0 };

export function createInitialFighter(id: string, ownerId: string): MutableEntityState {
  return {
    id,
    ownerId,
    kind: 'jet',
    position: { x: 0, y: 650, z: 0 },
    velocity: { x: 0, y: 0, z: -240 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    throttle: 0.72,
    health: 100,
    alive: true,
    vfx: {
      wingtipVortexIntensity: 0,
      shockDiamondIntensity: 0,
      shockDiamondFrequency: 0,
      afterburner: false,
      vaporConeIntensity: 0,
      mach: 240 / 340.29,
      angleOfAttackRad: 0,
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

  const pitchCmd = clamp(input.pitch, -1, 1);
  const rollCmd = clamp(input.roll, -1, 1);
  const yawCmd = clamp(input.yaw, -1, 1);
  state.throttle = clamp(input.throttle, 0, 1);
  const afterburnerOn = input.afterburner && state.throttle > 0.6;

  // Body-frame angular rate control (+X right, +Y up, -Z forward):
  // +pitch around +X raises nose (-Z toward +Y); -roll around -Z banks right; +yaw around +Y turns left.
  const targetWx = pitchCmd * spec.pitchRateMaxRadPerSec;
  const targetWy = yawCmd * spec.yawRateMaxRadPerSec;
  const targetWz = -rollCmd * spec.rollRateMaxRadPerSec;
  const blend = 1 - Math.exp(-spec.angularDamping * dt);
  state.angularVelocity.x += (targetWx - state.angularVelocity.x) * blend;
  state.angularVelocity.y += (targetWy - state.angularVelocity.y) * blend;
  state.angularVelocity.z += (targetWz - state.angularVelocity.z) * blend;

  // Unit quaternion integration (no Euler angles stored or integrated).
  quatIntegrateBodyOmega(
    state.orientation,
    state.angularVelocity.x,
    state.angularVelocity.y,
    state.angularVelocity.z,
    dt,
  );
  quatNormalizeInPlace(state.orientation);

  const atmo = sampleAtmosphere(state.position.y);
  const speed = vec3Length(state.velocity.x, state.velocity.y, state.velocity.z);
  const mach = speed / Math.max(atmo.speedOfSoundMps, 1);
  const qBar = 0.5 * atmo.densityKgPerM3 * speed * speed;

  // Compute body-frame velocity to derive aerodynamic angle of attack.
  quatRotateVec3InverseInto(
    state.orientation,
    state.velocity.x,
    state.velocity.y,
    state.velocity.z,
    _velBody,
  );
  const fwdSpeed = Math.max(-_velBody.z, 1);
  const aoaRad = clamp(Math.atan2(-_velBody.y, fwdSpeed), -0.45, 0.45);

  // Lift (along body +Y) and drag (opposite velocity) + thrust (along body -Z).
  const cl = clamp(spec.liftSlopePerRad * aoaRad + 0.14, -1.2, 1.85);
  const transonicWaveDrag = 0.045 * Math.exp(-Math.pow((mach - 1.0) / 0.12, 2));
  const cd = spec.baseDragCoeff + spec.inducedDragCoeff * cl * cl + transonicWaveDrag;

  const liftMag = qBar * spec.wingAreaM2 * cl;
  const dragMag = qBar * spec.wingAreaM2 * cd;
  const thrustMag = afterburnerOn
    ? spec.dryThrustNewtons * state.throttle +
      (spec.afterburnerThrustNewtons - spec.dryThrustNewtons) * ((state.throttle - 0.6) / 0.4)
    : spec.dryThrustNewtons * state.throttle;

  quatRotateVec3Into(state.orientation, 0, 0, -1, _forwardWorld);
  quatRotateVec3Into(state.orientation, 0, 1, 0, _upWorld);

  let dragX = 0;
  let dragY = 0;
  let dragZ = 0;
  if (speed > 0.1) {
    const invSpeed = 1 / speed;
    dragX = -state.velocity.x * invSpeed * dragMag;
    dragY = -state.velocity.y * invSpeed * dragMag;
    dragZ = -state.velocity.z * invSpeed * dragMag;
  }

  _forceWorld.x = _forwardWorld.x * thrustMag + _upWorld.x * liftMag + dragX;
  _forceWorld.y =
    _forwardWorld.y * thrustMag + _upWorld.y * liftMag + dragY - spec.massKg * GRAVITY_MPS2;
  _forceWorld.z = _forwardWorld.z * thrustMag + _upWorld.z * liftMag + dragZ;

  const invMass = 1 / spec.massKg;
  state.velocity.x += _forceWorld.x * invMass * dt;
  state.velocity.y += _forceWorld.y * invMass * dt;
  state.velocity.z += _forceWorld.z * invMass * dt;

  // Mild directional alignment (weathervane stability) so aircraft tracks nose without drifting forever.
  const newSpeed = Math.max(vec3Length(state.velocity.x, state.velocity.y, state.velocity.z), 45);
  const align = 1 - Math.exp(-2.2 * dt);
  state.velocity.x += (_forwardWorld.x * newSpeed - state.velocity.x) * align;
  state.velocity.y += (_forwardWorld.y * newSpeed - state.velocity.y) * align;
  state.velocity.z += (_forwardWorld.z * newSpeed - state.velocity.z) * align;

  state.position.x += state.velocity.x * dt;
  state.position.y += state.velocity.y * dt;
  state.position.z += state.velocity.z * dt;

  // Terrain clearance floor guard (prevents underground clipping in Phase 1).
  const minClearance = terrainHeightAt(state.position.x, state.position.z) + WORLD_FLOOR_MIN_METERS;
  if (state.position.y < minClearance) {
    state.position.y = minClearance;
    if (state.velocity.y < 0) state.velocity.y = 0;
  }

  // Aerodynamic VFX modulation (Wingtip Vortices, Shock Diamonds, Vapor Cone).
  const densityRatio = clamp(atmo.densityKgPerM3 / SEA_LEVEL_AIR_DENSITY, 0, 1.2);
  const aoaFactor = smoothstep(0.06, 0.28, Math.abs(aoaRad) + Math.abs(state.angularVelocity.x) * 0.14);
  const speedFactor = smoothstep(70, 220, newSpeed);
  state.vfx.wingtipVortexIntensity = clamp(aoaFactor * speedFactor * densityRatio, 0, 1);

  const abFactor = afterburnerOn ? clamp((state.throttle - 0.6) / 0.4, 0, 1) : 0;
  const nozzlePressureMod = clamp(1.15 - atmo.pressureRatio * 0.35 + mach * 0.25, 0.35, 1.8);
  state.vfx.afterburner = afterburnerOn;
  state.vfx.shockDiamondIntensity = afterburnerOn
    ? clamp((0.35 + 0.65 * abFactor) * nozzlePressureMod, 0, 1)
    : 0;
  state.vfx.shockDiamondFrequency = afterburnerOn ? 2.5 + mach * 1.4 + abFactor * 0.8 : 0;

  const transonicBand =
    smoothstep(0.9, 0.99, mach) * (1 - smoothstep(1.01, 1.12, mach));
  const clampedHumidity = clamp(humidity, 0, 1);
  state.vfx.vaporConeIntensity = clamp(
    transonicBand * (0.25 + 0.75 * clampedHumidity) * (0.75 + 0.25 * aoaFactor),
    0,
    1,
  );
  state.vfx.mach = mach;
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
    orientationQuat: [
      entity.orientation.x,
      entity.orientation.y,
      entity.orientation.z,
      entity.orientation.w,
    ],
    angularVelocityRadPerSec: [
      entity.angularVelocity.x,
      entity.angularVelocity.y,
      entity.angularVelocity.z,
    ],
    throttle: entity.throttle,
    health: entity.health,
    alive: entity.alive,
    vfx,
  };
}
