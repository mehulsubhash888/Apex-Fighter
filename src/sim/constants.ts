/** Fixed simulation cadence (60 Hz) and SI aerodynamic constants. */
export const FIXED_DT_SEC = 1 / 60;
export const MAX_FIXED_DT_SEC = 1 / 20;
export const MAX_ACCUMULATOR_STEPS = 5;
export const GRAVITY_MPS2 = 9.80665;
export const SEA_LEVEL_AIR_DENSITY = 1.225;
export const SEA_LEVEL_SPEED_OF_SOUND_MPS = 340.29;
export const WORLD_FLOOR_MIN_METERS = 2.5;
/**
 * Pacing & Perceived-Speed Illusion constants ("Sense of Speed"):
 * - GAME_TIME_SCALE slows the whole combat tempo harmoniously (jets, missiles, AA, turns, crashes)
 *   so dogfights and naval strikes feel readable and cinematic instead of chaotic.
 * - DISPLAY_SPEED_SCALE keeps the HUD airspeed/Mach readout feeling blazingly fast.
 */
export const GAME_TIME_SCALE = 0.58;
export const DISPLAY_SPEED_SCALE = 1.48;

export interface AirframeSpec {
  readonly massKg: number;
  readonly wingAreaM2: number;
  readonly aspectRatio: number;
  readonly oswaldEfficiency: number;
  readonly criticalAoaRad: number;
  readonly stallSpeedSeaLevelMps: number;
  readonly maxStructG: number;
  readonly minStructG: number;
  readonly maxSpeedMps: number;
  readonly dryThrustNewtons: number;
  readonly afterburnerThrustNewtons: number;
  readonly pitchRateMaxRadPerSec: number;
  readonly rollRateMaxRadPerSec: number;
  readonly yawRateMaxRadPerSec: number;
  readonly baseDragCoeff: number;
  readonly inducedDragCoeff: number;
  readonly liftSlopePerRad: number;
  readonly angularDamping: number;
}

export const DEFAULT_FIGHTER_SPEC: AirframeSpec = {
  massKg: 14500,
  wingAreaM2: 38.0,
  aspectRatio: 3.6,
  oswaldEfficiency: 0.82,
  criticalAoaRad: 0.48, // ~27.5 deg modern LERX/delta fighter critical AoA
  stallSpeedSeaLevelMps: 78, // ~152 kts / 281 kph level 1-G stall
  maxStructG: 9.0,
  minStructG: -3.0,
  maxSpeedMps: 590, // ~Mach 1.73
  dryThrustNewtons: 108000,
  afterburnerThrustNewtons: 192000,
  pitchRateMaxRadPerSec: 2.15,
  rollRateMaxRadPerSec: 4.1,
  yawRateMaxRadPerSec: 0.95,
  baseDragCoeff: 0.021,
  inducedDragCoeff: 0.088,
  liftSlopePerRad: 4.4,
  angularDamping: 5.5,
};

/** Simplified ISA troposphere/lower-stratosphere air density and speed of sound. */
export function sampleAtmosphere(altitudeMeters: number): {
  readonly densityKgPerM3: number;
  readonly speedOfSoundMps: number;
  readonly pressureRatio: number;
} {
  const h = Math.max(0, Math.min(altitudeMeters, 25000));
  const tempK = h <= 11000 ? 288.15 - 0.0065 * h : 216.65;
  const speedOfSoundMps = Math.sqrt(1.4 * 287.05 * tempK);
  let pressureRatio: number;
  if (h <= 11000) {
    pressureRatio = Math.pow(tempK / 288.15, 5.25588);
  } else {
    pressureRatio = 0.223361 * Math.exp((-GRAVITY_MPS2 * (h - 11000)) / (287.05 * 216.65));
  }
  const densityKgPerM3 = SEA_LEVEL_AIR_DENSITY * pressureRatio * (288.15 / tempK);
  return { densityKgPerM3, speedOfSoundMps, pressureRatio };
}
