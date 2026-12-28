import type { UpgradeLevels, UpgradeTrack } from '../../shared/MetaContracts';
import { AIRCRAFT_CLASSES, LIVERY_PRESETS, type HangarProgress } from '../sim/worldEvents';

export const MAX_UPGRADE_LEVEL = 4;

export const AIRCRAFT_UNLOCK_COSTS: readonly number[] = [0, 1200, 1800] as const;
export const LIVERY_UNLOCK_COSTS: readonly number[] = [0, 250, 350, 450, 550] as const;
export const UPGRADE_LEVEL_COSTS: readonly number[] = [250, 500, 850, 1300] as const;

export interface EffectiveAirframeStats {
  readonly thrust: number;
  readonly turn: number;
  readonly armor: number;
  readonly countermeasures: number;
  readonly firepower: number;
}

export interface UpgradeTrackSpec {
  readonly track: UpgradeTrack;
  readonly label: string;
  readonly summary: string;
}

export const UPGRADE_TRACK_SPECS: readonly UpgradeTrackSpec[] = [
  { track: 'engine', label: 'ENGINE THRUST', summary: '+8% thrust & climb energy per tier' },
  { track: 'turn', label: 'TURN AUTHORITY', summary: '+9% pitch/yaw/bank agility per tier' },
  { track: 'armor', label: 'HULL ARMOR', summary: '+18% flak & missile resistance per tier' },
  { track: 'countermeasures', label: 'COUNTERMEASURES', summary: '+1 extra flare charge per tier' },
] as const;

export function getAircraftUnlockCost(index: number): number {
  return AIRCRAFT_UNLOCK_COSTS[index] ?? 1800;
}

export function getLiveryUnlockCost(index: number): number {
  return LIVERY_UNLOCK_COSTS[index] ?? 500;
}

export function getUpgradeCost(currentLevel: number): number {
  if (currentLevel < 0 || currentLevel >= MAX_UPGRADE_LEVEL) return Infinity;
  return UPGRADE_LEVEL_COSTS[currentLevel] ?? Infinity;
}

export function canAffordUpgrade(credits: number, currentLevel: number): boolean {
  if (!Number.isFinite(credits) || credits < 0) return false;
  return currentLevel >= 0 && currentLevel < MAX_UPGRADE_LEVEL && credits >= getUpgradeCost(currentLevel);
}

export function canAffordAircraft(credits: number, index: number): boolean {
  if (!Number.isFinite(credits) || credits < 0) return false;
  return index >= 0 && index < AIRCRAFT_CLASSES.length && credits >= getAircraftUnlockCost(index);
}

export function getEffectiveStats(
  aircraftIndex: number,
  upgrades: UpgradeLevels,
): EffectiveAirframeStats {
  const cls = AIRCRAFT_CLASSES[aircraftIndex] ?? AIRCRAFT_CLASSES[0]!;
  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  return {
    thrust: clamp(cls.speedStat + upgrades.engine * 3.5),
    turn: clamp(cls.agilityStat + upgrades.turn * 3.5),
    armor: clamp(cls.armorStat + upgrades.armor * 4.0),
    countermeasures: clamp(50 + upgrades.countermeasures * 12),
    firepower: clamp(cls.firepowerStat),
  };
}

/** Computes exact stat delta bar values comparing current tier vs next tier. */
export function getUpgradeDeltaPreview(
  aircraftIndex: number,
  upgrades: UpgradeLevels,
  track: UpgradeTrack,
): { readonly before: EffectiveAirframeStats; readonly after: EffectiveAirframeStats; readonly delta: number } {
  const before = getEffectiveStats(aircraftIndex, upgrades);
  const nextLvl = Math.min(MAX_UPGRADE_LEVEL, upgrades[track] + 1);
  const nextUpgrades: UpgradeLevels = { ...upgrades, [track]: nextLvl };
  const after = getEffectiveStats(aircraftIndex, nextUpgrades);
  const statKey = track === 'engine' ? 'thrust' : track;
  return {
    before,
    after,
    delta: after[statKey] - before[statKey],
  };
}

/** Converts pure meta state to SimulationWorld's runtime HangarProgress contract. */
export function toRuntimeHangarProgress(params: {
  readonly credits: number;
  readonly selectedAircraftIndex: number;
  readonly selectedLiveryIndex: number;
  readonly upgrades: UpgradeLevels;
}): HangarProgress {
  const safeAir = Math.max(0, Math.min(AIRCRAFT_CLASSES.length - 1, Math.floor(params.selectedAircraftIndex)));
  const safeLiv = Math.max(0, Math.min(LIVERY_PRESETS.length - 1, Math.floor(params.selectedLiveryIndex)));
  return {
    credits: params.credits,
    aircraftIndex: safeAir,
    engineLevel: params.upgrades.engine,
    turnLevel: params.upgrades.turn,
    armorLevel: params.upgrades.armor,
    weaponsLevel: Math.min(4, Math.floor((params.upgrades.engine + params.upgrades.armor) * 0.5)),
    countermeasuresLevel: params.upgrades.countermeasures,
    liveryIndex: safeLiv,
  };
}
