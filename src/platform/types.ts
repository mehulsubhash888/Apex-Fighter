import type { QualityTier } from '../../shared/QualityTier';

export type PlatformTarget = 'standalone' | 'poki' | 'crazygames';
export type PlatformEnvironment = 'standalone' | 'poki' | 'local' | 'crazygames' | 'disabled' | 'unavailable';
export type DeviceType = 'desktop' | 'tablet' | 'mobile';
export type InputMode = 'keyboard' | 'touch';

export interface DeviceEnvProbe {
  readonly userAgent: string;
  readonly platform?: string | undefined;
  readonly maxTouchPoints?: number | undefined;
  readonly coarsePointer?: boolean | undefined;
  readonly noHover?: boolean | undefined;
  readonly uaDataMobile?: boolean | undefined;
  readonly minViewportPx?: number | undefined;
}

/**
 * Fallback device category heuristic used only when no portal SDK supplies a device type.
 * Deliberately avoids classifying touchscreen laptops as mobile/tablet by requiring
 * coarse primary pointer / no-hover or explicit mobile UA signals.
 */
export function detectFallbackDeviceType(probe?: DeviceEnvProbe): DeviceType {
  const env: DeviceEnvProbe = probe ?? (() => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') {
      return { userAgent: '' };
    }
    const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
    const mm = typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : null;
    return {
      userAgent: nav.userAgent || '',
      platform: nav.platform || '',
      maxTouchPoints: nav.maxTouchPoints ?? 0,
      coarsePointer: mm ? mm('(pointer: coarse)').matches : false,
      noHover: mm ? mm('(hover: none)').matches : false,
      uaDataMobile: nav.userAgentData?.mobile,
      minViewportPx: Math.min(window.innerWidth || 0, window.innerHeight || 0),
    };
  })();

  const ua = env.userAgent;
  const isIpad = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && (env.maxTouchPoints ?? 0) > 1);
  const isTabletUa = isIpad || /Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const isMobileUa = env.uaDataMobile === true || /iPhone|iPod|Android.*Mobile|Windows Phone|Mobile/i.test(ua);

  // Explicit desktop primary pointer (mouse/trackpad + hover) stays desktop even with a touchscreen.
  if (env.coarsePointer === false && env.noHover === false && !isMobileUa && !isTabletUa) {
    return 'desktop';
  }
  if (isTabletUa) return 'tablet';
  if (isMobileUa) return 'mobile';
  if (env.coarsePointer && env.noHover) {
    const minDim = env.minViewportPx ?? 0;
    return minDim > 0 && minDim < 600 ? 'mobile' : 'tablet';
  }
  return 'desktop';
}

export function normalizeDeviceType(value: unknown): DeviceType | null {
  return value === 'desktop' || value === 'tablet' || value === 'mobile' ? value : null;
}

export function resolveInitialInputMode(deviceType: DeviceType, stored: string | null): InputMode {
  if (stored === 'keyboard' || stored === 'touch') return stored;
  return deviceType === 'mobile' || deviceType === 'tablet' ? 'touch' : 'keyboard';
}

export interface SafeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): boolean;
  removeItem(key: string): boolean;
}

export interface AdLifecycleHandlers {
  onAdStart?(): void;
  onAdEnd?(): void;
}

export const INTERSTITIAL_COOLDOWN_MS = 90_000;

export function shouldShowRewardedAdButton(
  target: PlatformTarget,
  environment: PlatformEnvironment,
): boolean {
  if (target === 'standalone') return false;
  return environment !== 'disabled' && environment !== 'unavailable';
}

export function shouldTriggerInterstitialAd(params: {
  readonly target: PlatformTarget;
  readonly environment: PlatformEnvironment;
  readonly sortiesEndedCount: number;
  readonly lastInterstitialMs: number;
  readonly nowMs: number;
}): boolean {
  if (params.target === 'standalone') return false;
  if (params.environment === 'disabled' || params.environment === 'unavailable') return false;
  if (params.sortiesEndedCount < 1) return false;
  if (params.lastInterstitialMs > 0 && params.nowMs - params.lastInterstitialMs < INTERSTITIAL_COOLDOWN_MS) {
    return false;
  }
  return true;
}

/**
 * Isolated portal SDK boundary.
 * Zero physics or shader modules may import from src/platform/.
 * Never add custom fullscreen buttons or unapproved external network calls inside adapters.
 */
export interface PlatformAdapter {
  readonly target: PlatformTarget;
  readonly environment: PlatformEnvironment;
  readonly deviceType: DeviceType;
  readonly recommendedQuality: QualityTier;
  readonly storage: SafeStorage;
  readonly isGameplayActive: boolean;
  init(): Promise<void>;
  setAdLifecycleHandlers(handlers: AdLifecycleHandlers): void;
  loadingStart(): void;
  loadingFinished(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  happyTime(): void;
  showInterstitialAd(): Promise<boolean>;
  showRewardedAd(): Promise<boolean>;
  dispose(): void;
}

/** try/catch-guarded storage wrapper safe in sandboxed Poki/CrazyGames iframes & private browsing. */
export function createSafeStorage(backing?: Storage | null): SafeStorage {
  const resolveBacking = (): Storage | null => {
    if (backing !== undefined) return backing;
    try {
      return typeof window !== 'undefined' ? window.localStorage : null;
    } catch {
      return null;
    }
  };
  return {
    getItem(key: string): string | null {
      try {
        return resolveBacking()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): boolean {
      try {
        const s = resolveBacking();
        if (!s) return false;
        s.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
    removeItem(key: string): boolean {
      try {
        const s = resolveBacking();
        if (!s) return false;
        s.removeItem(key);
        return true;
      } catch {
        return false;
      }
    },
  };
}
