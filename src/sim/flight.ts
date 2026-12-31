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
  sampleAtmosphere,
  type AirframeSpec,
} from './constants';

export interface PilotInput {
  readonly seq: number;
  /** [-1, 1]: positive pitches nose UP (+Y) in body frame, negative dives nose DOWN (-Y). */
  readonly pitch: number;
  /** [-1, 1]: positive banks right wing down. */
  readonly roll: number;
  /** [-1, 1]: positive yaws nose left (RH +Y up). */
  readonly yaw: number;
  /** [0, 1] dry throttle target. */
  readonly throttle: number;
  readonly afterburner: boolean;
}

export interface AfterburnerControlState {
  throttle: number;
  afterburner: boolean;
  /** Explicit pilot F-key preference; null follows automatic boost/brake/auto-accel behavior. */
  afterburnerOverride: boolean | null;
}

export function resolveInitialAutoAccel(stored: string | null | undefined): boolean {
  if (stored === 'on') return true;
  if (stored === 'off') return false;
  return false;
}

export function resetAfterburnerControl(
  state: AfterburnerControlState,
  initialThrottle: number,
  allowStationary = false,
): void {
  if (allowStationary) {
    state.throttle = clamp(initialThrottle, 0, 1);
    state.afterburner = state.throttle > 0.55;
    state.afterburnerOverride = null;
    return;
  }
  state.throttle = clamp(initialThrottle, 0.22, 1);
  state.afterburner = true;
  state.afterburnerOverride = null;
}

export function toggleAfterburnerKey(
  state: AfterburnerControlState,
  isRepeat = false,
): boolean {
  if (isRepeat) return state.afterburner;
  const next = !(state.afterburnerOverride ?? state.afterburner);
  state.afterburnerOverride = next;
  state.afterburner = next;
  return next;
}

export function stepAfterburnerControl(
  state: AfterburnerControlState,
  params: {
    readonly boostHeld: boolean;
    readonly brakeHeld: boolean;
    readonly autoAccel: boolean;
    readonly dtSec: number;
    readonly allowZeroThrottle?: boolean | undefined;
  },
): void {
  const dt = clamp(params.dtSec, 0, 0.1);
  const minThr = params.allowZeroThrottle ? 0 : 0.22;
  if (params.boostHeld) {
    state.throttle = Math.min(1, state.throttle + 0.68 * dt);
    state.afterburnerOverride = null;
    state.afterburner = state.throttle > 0.55;
  } else if (params.brakeHeld) {
    state.throttle = Math.max(minThr, state.throttle - 0.68 * dt);
    if (state.throttle < 0.62) {
      state.afterburner = false;
      if (state.afterburnerOverride === true) state.afterburnerOverride = null;
    }
  } else if (params.autoAccel) {
    if (state.throttle < 0.92) {
      state.throttle = Math.min(0.92, state.throttle + 0.24 * dt);
    }
    if (state.afterburnerOverride === null) {
      state.afterburner = true;
    }
  }
  if (state.afterburnerOverride !== null) {
    state.afterburner = state.afterburnerOverride;
  }
}

export interface FlightStepOptions {
  /** Enable real aerodynamic stall, gravity bleed, and G-load simulation (default true). */
  readonly realAero?: boolean | undefined;
  /** When true, aircraft keeps optional fly-by-wire auto-level assist; default false = pure manual 360° attitude. */
  readonly autoLevelRoll?: boolean | undefined;
  /** Optional ocean surface level used to calculate true radar altitude (AGL). */
  readonly waterLevelMeters?: number | null | undefined;
  /** Optional thrust multiplier from Hangar upgrades. */
  readonly engineMult?: number | undefined;
  /** Optional turn authority multiplier from Hangar upgrades. */
  readonly turnMult?: number | undefined;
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
  /** Real-time flight telemetry & physiological limits (local sim, zero netcode break). */
  gLoad: number;
  fuel: number;
  stallActive: boolean;
  overGActive: boolean;
  overspeedActive: boolean;
  blackoutFactor: number;
  redoutFactor: number;
  aglMeters: number;
  timeToImpactSec: number;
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
const _liftDirWorld: MutableVec3 = { x: 0, y: 1, z: 0 };
const _forwardWorld: MutableVec3 = { x: 0, y: 0, z: -1 };
const _upWorld: MutableVec3 = { x: 0, y: 1, z: 0 };
const _rightWorld: MutableVec3 = { x: 1, y: 0, z: 0 };
const _worldUpBody: MutableVec3 = { x: 0, y: 1, z: 0 };

const ARCADE_MAX_BANK_RAD = (38 * Math.PI) / 180; // Crisp 38° max bank cap — zero barrel rolling!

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
    gLoad: 1.0,
    fuel: 100,
    stallActive: false,
    overGActive: false,
    overspeedActive: false,
    blackoutFactor: 0,
    redoutFactor: 0,
    aglMeters: 220,
    timeToImpactSec: Infinity,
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

/**
 * Quaternion 6-DOF aerodynamic step with:
 * - Real ISA air density & dynamic pressure q = 0.5 * rho * V^2
 * - Linear CL(alpha) + critical AoA stall drop-off + stall buffet / wing-drop / nose-drop
 * - Oswald induced drag CDi = CL^2 / (pi * AR * e) + transonic wave drag bump
 * - True gravity energy exchange (dive accelerates, steep climb bleeds speed to stall!)
 * - Structural G-load (+9G/-3G Over-G warning), pilot blackout / redout, and fuel burn
 * - ZERO fake ground bounce or invisible auto-pull-up pillow!
 */
export function stepFighter6Dof(
  state: MutableEntityState,
  input: PilotInput,
  dtRaw: number,
  humidity: number,
  terrainHeightAt: (x: number, z: number) => number,
  spec: AirframeSpec = DEFAULT_FIGHTER_SPEC,
  options?: FlightStepOptions,
): void {
  if (!state.alive) return;
  const dt = clamp(dtRaw, 1e-5, MAX_FIXED_DT_SEC);
  const autoLevel = options?.autoLevelRoll ?? false;
  const engineMult = options?.engineMult ?? 1.0;
  const turnMult = options?.turnMult ?? 1.0;

  const pitchCmd = clamp(input.pitch, -1, 1);
  const rollCmd = clamp(input.roll, -1, 1);
  const yawCmd = clamp(input.yaw, -1, 1);
  state.throttle = clamp(input.throttle, 0.0, 1);
  const hasFuel = state.fuel > 0.2;
  const afterburnerOn = hasFuel && input.afterburner && state.throttle > 0.55;

  // Realistic fuel consumption (gentle enough for long dogfights, drains faster on AB).
  if (state.kind === 'jet' && state.ownerId === 'local') {
    const burnRate = afterburnerOn ? 0.42 : 0.14 * state.throttle;
    state.fuel = clamp(state.fuel - burnRate * dt, 0, 100);
  }

  // Attitude control authority scales smoothly with dynamic airspeed (mushy near stall, G-limited supersonic!).
  const speedPre = Math.max(vec3Length(state.velocity.x, state.velocity.y, state.velocity.z), 1);
  const controlAuthority = clamp(speedPre / 135, 0.30, 1.05) * turnMult;
  const cornerLimiter = clamp(250 / Math.max(speedPre, 1), 0.50, 1.0);

  quatRotateVec3Into(state.orientation, 1, 0, 0, _rightWorld);
  quatRotateVec3Into(state.orientation, 0, 1, 0, _upWorld);
  quatRotateVec3Into(state.orientation, 0, 0, -1, _forwardWorld);

  let targetWx = pitchCmd * spec.pitchRateMaxRadPerSec * controlAuthority * cornerLimiter;
  let targetWy = 0;
  let targetWz = 0;
  let worldYawRateRadPerSec = 0;

  if (autoLevel) {
    // Arcade mode:
    // 1. Bank ONLY up to ±38° while steering left/right — NEVER barrel roll upside down!
    // 2. Smoothly snap wings straight back to 0° level the moment steering is released!
    // 3. Apply turn yaw around WORLD +Y so turning stays crisp & level instead of nosing down!
    const currentBankRad = Math.atan2(-_rightWorld.y, Math.max(0.05, _upWorld.y));
    const desiredBankRad = rollCmd * ARCADE_MAX_BANK_RAD;
    const bankErr = desiredBankRad - currentBankRad;
    targetWz = clamp(-bankErr * 7.2, -2.9, 2.9);

    // Gently return nose toward level flight when pitch controls are released (if not stalling).
    if (Math.abs(pitchCmd) < 0.02 && !state.stallActive && Math.abs(_forwardWorld.y) < 0.55) {
      const pitchAngle = Math.asin(clamp(_forwardWorld.y, -1, 1));
      targetWx += clamp(-pitchAngle * 0.85, -0.35, 0.35);
    }

    const turnRateRadPerSec = (yawCmd * 1.15 - rollCmd * 0.25) * controlAuthority;
    quatRotateVec3InverseInto(state.orientation, 0, 1, 0, _worldUpBody);
    targetWx += _worldUpBody.x * turnRateRadPerSec;
    targetWy = _worldUpBody.y * turnRateRadPerSec;
    targetWz += _worldUpBody.z * turnRateRadPerSec;
  } else {
    // Manual 360° attitude control: direct body pitch & full-360° roll (no bank clamp, no auto-leveling).
    // Apply world +Y heading turn via exact quaternion left-multiplication (not damped body Wx/Wy/Wz) so
    // alternating left/right turns never accumulate lagged nose-down pitch kicks or bogus negative-G spikes!
    targetWz = -rollCmd * spec.rollRateMaxRadPerSec * 0.96 * controlAuthority;
    const uprightFactor = clamp(_upWorld.y, 0, 1);
    const bankYaw = Math.abs(yawCmd) < 0.02 ? clamp(-_rightWorld.y, -1, 1) * 0.42 * uprightFactor : 0;
    worldYawRateRadPerSec = yawCmd * 1.15 * controlAuthority + bankYaw;
  }

  // Post-stall nose-drop & slight wing-drop when airflow separates!
  if (state.stallActive) {
    const dropDir = _rightWorld.y >= 0 ? 1 : -1;
    targetWx -= 0.78;
    targetWz += dropDir * (autoLevel ? 0.32 : 0.62);
  }

  const blend = 1 - Math.exp(-(spec.angularDamping + 2.8) * dt);
  state.angularVelocity.x += (targetWx - state.angularVelocity.x) * blend;
  state.angularVelocity.y += (targetWy - state.angularVelocity.y) * blend;
  state.angularVelocity.z += (targetWz - state.angularVelocity.z) * blend;

  // Exact exponential-map unit quaternion attitude integration (NO Euler flight state!).
  quatIntegrateBodyOmega(
    state.orientation,
    state.angularVelocity.x,
    state.angularVelocity.y,
    state.angularVelocity.z,
    dt,
  );
  if (Math.abs(worldYawRateRadPerSec) > 1e-6) {
    // Left-multiply pure world +Y rotation [0, sin(θ/2), 0, cos(θ/2)] so pitch angle stays invariant during turns.
    const half = worldYawRateRadPerSec * dt * 0.5;
    const sy = Math.sin(half);
    const cy = Math.cos(half);
    const qx = state.orientation.x;
    const qy = state.orientation.y;
    const qz = state.orientation.z;
    const qw = state.orientation.w;
    state.orientation.x = cy * qx + sy * qz;
    state.orientation.y = cy * qy + sy * qw;
    state.orientation.z = cy * qz - sy * qx;
    state.orientation.w = cy * qw - sy * qy;
  }
  quatNormalizeInPlace(state.orientation);

  // Hard bank-angle safety clamp in Arcade mode so even extreme combinations never roll past ±40°.
  if (autoLevel) {
    quatRotateVec3Into(state.orientation, 1, 0, 0, _rightWorld);
    quatRotateVec3Into(state.orientation, 0, 1, 0, _upWorld);
    const maxAllowed = ARCADE_MAX_BANK_RAD + 0.04;
    const postBank = Math.atan2(-_rightWorld.y, Math.max(0.05, _upWorld.y));
    if (Math.abs(postBank) > maxAllowed) {
      const correction = postBank - Math.sign(postBank) * maxAllowed;
      quatIntegrateBodyOmega(state.orientation, 0, 0, correction, 1.0);
      quatNormalizeInPlace(state.orientation);
    }
  }

  quatRotateVec3Into(state.orientation, 0, 0, -1, _forwardWorld);
  quatRotateVec3Into(state.orientation, 0, 1, 0, _upWorld);
  quatRotateVec3Into(state.orientation, 1, 0, 0, _rightWorld);

  const atmo = sampleAtmosphere(state.position.y);
  const speed = Math.max(vec3Length(state.velocity.x, state.velocity.y, state.velocity.z), 0.1);
  const mach = speed / Math.max(atmo.speedOfSoundMps, 1);

  quatRotateVec3InverseInto(
    state.orientation,
    state.velocity.x,
    state.velocity.y,
    state.velocity.z,
    _velBody,
  );
  const fwdSpeed = Math.max(-_velBody.z, 1);
  const aoaRad = clamp(Math.atan2(-_velBody.y, fwdSpeed), -0.85, 0.85);
  const absAoa = Math.abs(aoaRad);

  // Real dynamic pressure & wing lift/drag coefficients.
  const qDyn = 0.5 * atmo.densityKgPerM3 * speed * speed;
  const speedRatio = Math.sqrt(Math.max(0.1, atmo.densityKgPerM3 / SEA_LEVEL_AIR_DENSITY));
  const eas = speed * speedRatio; // Equivalent Airspeed (m/s)

  // Stall occurs if AoA exceeds critical angle OR airspeed drops below turn-G adjusted stall speed.
  const loadFactorAbs = Math.max(1, Math.abs(state.gLoad));
  const turnStallSpeed = spec.stallSpeedSeaLevelMps * Math.sqrt(clamp(loadFactorAbs, 1, 5));
  const isStalling = state.kind === 'jet' && (absAoa > spec.criticalAoaRad || eas < turnStallSpeed);
  state.stallActive = isStalling;

  // Lift coefficient C_L: linear rise up to critical AoA, then smooth post-stall collapse!
  let cL = spec.liftSlopePerRad * aoaRad;
  if (absAoa > spec.criticalAoaRad) {
    const excess = clamp((absAoa - spec.criticalAoaRad) / 0.35, 0, 1);
    cL = Math.sign(aoaRad) * (spec.liftSlopePerRad * spec.criticalAoaRad * (1 - 0.62 * excess));
  }
  // Baseline trim lift resists gravity gently when upright so manual pitch holds straight without unwanted drift.
  // Scales down smoothly near vertical/inverted so full 360° loops & inverted flight stay clean and predictable.
  const trimCl = clamp((spec.massKg * GRAVITY_MPS2) / Math.max(qDyn * spec.wingAreaM2, 1), 0, 1.35);
  const totalCl = clamp(cL + (isStalling ? trimCl * 0.35 : trimCl * Math.max(0, _upWorld.y)), -1.8, 2.2);

  // Induced Drag (Oswald efficiency!) + Parasitic Drag + Transonic Wave Drag + Stall Separation Drag!
  const cDi = (totalCl * totalCl) / Math.max(Math.PI * spec.aspectRatio * spec.oswaldEfficiency, 0.5);
  const waveBand = smoothstep(0.88, 1.02, mach) * (1 - smoothstep(1.06, 1.45, mach));
  const cDWave = waveBand * 0.045;
  const cDStall = isStalling ? 0.16 : 0;
  const cD = spec.baseDragCoeff + cDi + cDWave + cDStall;

  // True aerodynamic forces (Newtons) in world frame.
  const liftMag = qDyn * spec.wingAreaM2 * totalCl;
  const dragMag = qDyn * spec.wingAreaM2 * cD;
  const thrustN = hasFuel
    ? (afterburnerOn ? spec.afterburnerThrustNewtons : spec.dryThrustNewtons * state.throttle) * engineMult
    : 0;

  // True normal G-load calibrated to fighter angular turn rate (corner-velocity FBW: max ~+9.4G / -2.8G).
  // Normal gentle dives read -0.5G to -2.2G; extreme supersonic hard pulls trigger OVER-G & blackout!
  const turnAccelMps2 = state.angularVelocity.x * speed * 0.28;
  const rawG = clamp(_upWorld.y + turnAccelMps2 / GRAVITY_MPS2, -3.8, 10.6);
  state.gLoad += (rawG - state.gLoad) * (1 - Math.exp(-7.5 * dt));
  state.overGActive = state.gLoad > spec.maxStructG || state.gLoad < spec.minStructG;
  state.overspeedActive = speed > 540;

  // Physiological blackout (sustained +6.5G+) & redout (sustained -2.0G+).
  if (state.gLoad > 6.5) {
    state.blackoutFactor = clamp(state.blackoutFactor + (state.gLoad - 6.0) * 0.14 * dt, 0, 0.92);
  } else {
    state.blackoutFactor = clamp(state.blackoutFactor - 0.52 * dt, 0, 1);
  }
  if (state.gLoad < -2.0) {
    state.redoutFactor = clamp(state.redoutFactor + (-1.8 - state.gLoad) * 0.24 * dt, 0, 0.85);
  } else {
    state.redoutFactor = clamp(state.redoutFactor - 0.60 * dt, 0, 1);
  }

  // Lift vector acts perpendicular to velocity toward aircraft dorsal axis.
  const invV = 1 / speed;
  const vxN = state.velocity.x * invV;
  const vyN = state.velocity.y * invV;
  const vzN = state.velocity.z * invV;
  const dotUpV = _upWorld.x * vxN + _upWorld.y * vyN + _upWorld.z * vzN;
  _liftDirWorld.x = _upWorld.x - vxN * dotUpV;
  _liftDirWorld.y = _upWorld.y - vyN * dotUpV;
  _liftDirWorld.z = _upWorld.z - vzN * dotUpV;
  const lLen = vec3Length(_liftDirWorld.x, _liftDirWorld.y, _liftDirWorld.z);
  if (lLen > 1e-4) {
    _liftDirWorld.x /= lLen; _liftDirWorld.y /= lLen; _liftDirWorld.z /= lLen;
  } else {
    _liftDirWorld.x = _upWorld.x; _liftDirWorld.y = _upWorld.y; _liftDirWorld.z = _upWorld.z;
  }

  // World net force = Thrust + Lift + Drag + Gravity!
  const effectiveLift = isStalling ? liftMag * 0.42 : liftMag;
  _forceWorld.x = _forwardWorld.x * thrustN + _liftDirWorld.x * effectiveLift - vxN * dragMag;
  _forceWorld.y = _forwardWorld.y * thrustN + _liftDirWorld.y * effectiveLift - vyN * dragMag - spec.massKg * GRAVITY_MPS2;
  _forceWorld.z = _forwardWorld.z * thrustN + _liftDirWorld.z * effectiveLift - vzN * dragMag;

  const invMass = 1 / Math.max(spec.massKg, 1);
  state.velocity.x += _forceWorld.x * invMass * dt;
  state.velocity.y += _forceWorld.y * invMass * dt;
  state.velocity.z += _forceWorld.z * invMass * dt;

  // Responsive FBW velocity alignment (normal turns hold realistic 6-16 deg AoA; loose during stall!).
  const curSpeed = clamp(vec3Length(state.velocity.x, state.velocity.y, state.velocity.z), 12, spec.maxSpeedMps);
  const alignRate = isStalling ? 0.65 : 6.2;
  const align = 1 - Math.exp(-alignRate * dt);
  state.velocity.x += (_forwardWorld.x * curSpeed - state.velocity.x) * align;
  state.velocity.y += (_forwardWorld.y * curSpeed - state.velocity.y) * align;
  state.velocity.z += (_forwardWorld.z * curSpeed - state.velocity.z) * align;

  // Re-clamp max speed (overspeed drag cap keeps simulation numerically bounded).
  const finalSpeed = vec3Length(state.velocity.x, state.velocity.y, state.velocity.z);
  if (finalSpeed > spec.maxSpeedMps) {
    const s = spec.maxSpeedMps / finalSpeed;
    state.velocity.x *= s; state.velocity.y *= s; state.velocity.z *= s;
  }

  state.position.x += state.velocity.x * dt;
  state.position.y += state.velocity.y * dt;
  state.position.z += state.velocity.z * dt;

  // Ceiling density cap (no ground bounce — crashing is handled explicitly by SimulationWorld!).
  if (state.position.y > 4200) {
    state.position.y = 4200;
    if (state.velocity.y > 0) state.velocity.y *= -0.15;
  }

  // Real Radar Altimeter (AGL) & GPWS Time-to-Impact projection!
  const waterY = options?.waterLevelMeters ?? -999;
  const surfaceY = Math.max(terrainHeightAt(state.position.x, state.position.z), waterY);
  state.aglMeters = Math.max(0, state.position.y - surfaceY);
  state.timeToImpactSec = state.velocity.y < -4 ? state.aglMeters / -state.velocity.y : Infinity;

  // Aerodynamic VFX modulation.
  const densityRatio = clamp(atmo.densityKgPerM3 / SEA_LEVEL_AIR_DENSITY, 0, 1.2);
  const gFactor = smoothstep(0.05, 0.35, absAoa + Math.abs(state.gLoad - 1) * 0.08 + Math.abs(state.angularVelocity.z) * 0.12);
  const baseCruiseTrail = smoothstep(130, 260, finalSpeed) * 0.34;
  state.vfx.wingtipVortexIntensity = clamp((baseCruiseTrail + gFactor * 0.72) * densityRatio, 0, 1);

  const abFactor = afterburnerOn ? clamp((state.throttle - 0.5) / 0.5, 0, 1) : 0;
  const nozzlePressureMod = clamp(1.12 - atmo.pressureRatio * 0.28 + mach * 0.22, 0.45, 1.6);
  state.vfx.afterburner = afterburnerOn;
  state.vfx.shockDiamondIntensity = afterburnerOn
    ? clamp((0.52 + 0.48 * abFactor) * nozzlePressureMod, 0, 1)
    : 0.18 * smoothstep(0.5, 1.0, state.throttle);
  state.vfx.shockDiamondFrequency = afterburnerOn ? 7.0 + mach * 2.2 : 4.5;

  const newMach = finalSpeed / Math.max(atmo.speedOfSoundMps, 1);
  const transonicBand = smoothstep(0.90, 0.99, newMach) * (1 - smoothstep(1.01, 1.15, newMach));
  const clampedHumidity = clamp(humidity, 0, 1);
  state.vfx.vaporConeIntensity = clamp(
    transonicBand * (0.30 + 0.70 * clampedHumidity) * (0.8 + 0.2 * gFactor),
    0,
    1,
  );
  state.vfx.mach = newMach;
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
