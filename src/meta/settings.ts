import type { QualityTier } from '../../shared/QualityTier';
import type { TouchHandedness, TouchStickMode } from '../input/touchControls';
import {
  resolveInitialInputMode,
  type DeviceType,
  type InputMode,
  type SafeStorage,
} from '../platform/types';
import { resolveInitialAutoAccel } from '../sim/flight';
import type { ControlScheme, FlightAssistMode } from '../sim/worldEvents';

export const SETTINGS_KEYS = {
  ctrl: 'apex_ctrl_v1',
  flightAssist: 'apex_flight_assist_v1',
  autoAccel: 'apex_auto_accel_v1',
  inputMode: 'apex_input_mode_v1',
  volume: 'apex_volume_v1',
  muted: 'apex_muted_v1',
  quality: 'apex_quality_v1',
  autoQuality: 'apex_auto_quality_v1',
  sensitivity: 'apex_sensitivity_v1',
  reducedMotion: 'apex_reduced_motion_v1',
  uiTextSize: 'apex_ui_text_size_v1',
  touchLayoutOffset: 'apex_touch_offset_v1',
  touchStickMode: 'apex_touch_stick_mode_v1',
  touchHandedness: 'apex_touch_hand_v1',
} as const;

export type UiTextSize = 'normal' | 'large';
export type TouchLayoutOffset = 'low' | 'mid' | 'high';

export const MIN_SENSITIVITY = 0.6;
export const MAX_SENSITIVITY = 1.5;
export const DEFAULT_VOLUME = 0.85;
export const DEFAULT_SENSITIVITY = 1.0;

export interface GameSettings {
  volume: number;
  muted: boolean;
  quality: QualityTier;
  autoQuality: boolean;
  controlScheme: ControlScheme;
  flightAssist: FlightAssistMode;
  autoAccel: boolean;
  sensitivity: number;
  inputMode: InputMode;
  reducedMotion: boolean;
  uiTextSize: UiTextSize;
  touchLayoutOffset: TouchLayoutOffset;
  touchStickMode: TouchStickMode;
  touchHandedness: TouchHandedness;
}

export function clampVolume(value: unknown, fallback: number = DEFAULT_VOLUME): number {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

export function clampSensitivity(value: unknown, fallback: number = DEFAULT_SENSITIVITY): number {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.max(MIN_SENSITIVITY, Math.min(MAX_SENSITIVITY, Math.round(n * 20) / 20));
}

function isQualityTier(value: string | null): value is QualityTier {
  return value === 'portal-fast' || value === 'standard' || value === 'cinema';
}

export function detectPrefersReducedMotion(): boolean {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
  } catch {
    // Ignore restricted environments.
  }
  return false;
}

/**
 * Loads all working player preferences from safe storage, preserving legacy keys
 * (`apex_ctrl_v1`, `apex_auto_accel_v1`, `apex_input_mode_v1`) and keeping
 * auto-acceleration OFF by default when no saved preference exists.
 */
function isTouchLayoutOffset(value: string | null): value is TouchLayoutOffset {
  return value === 'low' || value === 'mid' || value === 'high';
}

export function loadGameSettings(
  storage: SafeStorage,
  deviceType: DeviceType,
  recommendedQuality: QualityTier,
  prefersReducedMotion: boolean = detectPrefersReducedMotion(),
): GameSettings {
  const savedQuality = storage.getItem(SETTINGS_KEYS.quality);
  const savedAutoQuality = storage.getItem(SETTINGS_KEYS.autoQuality);
  const savedMuted = storage.getItem(SETTINGS_KEYS.muted);
  const savedReduced = storage.getItem(SETTINGS_KEYS.reducedMotion);
  const savedTextSize = storage.getItem(SETTINGS_KEYS.uiTextSize);
  const savedTouchOffset = storage.getItem(SETTINGS_KEYS.touchLayoutOffset);
  const savedStickMode = storage.getItem(SETTINGS_KEYS.touchStickMode);
  const savedHand = storage.getItem(SETTINGS_KEYS.touchHandedness);
  return {
    volume: clampVolume(storage.getItem(SETTINGS_KEYS.volume), DEFAULT_VOLUME),
    muted: savedMuted === '1' || savedMuted === 'true',
    quality: isQualityTier(savedQuality) ? savedQuality : recommendedQuality,
    autoQuality: savedAutoQuality === '0' || savedAutoQuality === 'false' ? false : true,
    controlScheme: storage.getItem(SETTINGS_KEYS.ctrl) === 'sim-inverted' ? 'sim-inverted' : 'arcade',
    flightAssist: storage.getItem(SETTINGS_KEYS.flightAssist) === 'auto-level' ? 'auto-level' : 'manual',
    autoAccel: resolveInitialAutoAccel(storage.getItem(SETTINGS_KEYS.autoAccel)),
    sensitivity: clampSensitivity(storage.getItem(SETTINGS_KEYS.sensitivity), DEFAULT_SENSITIVITY),
    inputMode: resolveInitialInputMode(deviceType, storage.getItem(SETTINGS_KEYS.inputMode)),
    reducedMotion:
      savedReduced === '1' || savedReduced === 'true'
        ? true
        : savedReduced === '0' || savedReduced === 'false'
          ? false
          : prefersReducedMotion,
    uiTextSize: savedTextSize === 'large' ? 'large' : 'normal',
    touchLayoutOffset: isTouchLayoutOffset(savedTouchOffset) ? savedTouchOffset : 'low',
    touchStickMode: savedStickMode === 'fixed' ? 'fixed' : 'floating',
    touchHandedness: savedHand === 'left' ? 'left' : 'right',
  };
}

export function saveGameSetting<K extends keyof GameSettings>(
  storage: SafeStorage,
  key: K,
  value: GameSettings[K],
): void {
  switch (key) {
    case 'volume':
      storage.setItem(SETTINGS_KEYS.volume, String(clampVolume(value)));
      break;
    case 'muted':
      storage.setItem(SETTINGS_KEYS.muted, value ? '1' : '0');
      break;
    case 'quality':
      storage.setItem(SETTINGS_KEYS.quality, String(value));
      break;
    case 'autoQuality':
      storage.setItem(SETTINGS_KEYS.autoQuality, value ? '1' : '0');
      break;
    case 'controlScheme':
      storage.setItem(SETTINGS_KEYS.ctrl, String(value));
      break;
    case 'flightAssist':
      storage.setItem(SETTINGS_KEYS.flightAssist, value === 'auto-level' ? 'auto-level' : 'manual');
      break;
    case 'autoAccel':
      storage.setItem(SETTINGS_KEYS.autoAccel, value ? 'on' : 'off');
      break;
    case 'sensitivity':
      storage.setItem(SETTINGS_KEYS.sensitivity, String(clampSensitivity(value)));
      break;
    case 'inputMode':
      storage.setItem(SETTINGS_KEYS.inputMode, String(value));
      break;
    case 'reducedMotion':
      storage.setItem(SETTINGS_KEYS.reducedMotion, value ? '1' : '0');
      break;
    case 'uiTextSize':
      storage.setItem(SETTINGS_KEYS.uiTextSize, value === 'large' ? 'large' : 'normal');
      break;
    case 'touchLayoutOffset':
      storage.setItem(SETTINGS_KEYS.touchLayoutOffset, String(value));
      break;
    case 'touchStickMode':
      storage.setItem(SETTINGS_KEYS.touchStickMode, value === 'fixed' ? 'fixed' : 'floating');
      break;
    case 'touchHandedness':
      storage.setItem(SETTINGS_KEYS.touchHandedness, value === 'left' ? 'left' : 'right');
      break;
  }
}
