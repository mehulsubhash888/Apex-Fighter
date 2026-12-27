import type { QualityTier } from '../../shared/QualityTier';

export type PlatformTarget = 'standalone' | 'poki' | 'crazygames';

export interface SafeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): boolean;
  removeItem(key: string): boolean;
}

/**
 * Isolated portal SDK boundary.
 * Zero physics or shader modules may import from src/platform/.
 * Never add custom fullscreen buttons or unapproved external network calls inside adapters.
 */
export interface PlatformAdapter {
  readonly target: PlatformTarget;
  readonly recommendedQuality: QualityTier;
  readonly storage: SafeStorage;
  readonly isGameplayActive: boolean;
  init(): Promise<void>;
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
