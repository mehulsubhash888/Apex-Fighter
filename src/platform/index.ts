import { CrazyGamesPlatformAdapter } from './crazygames';
import { PokiPlatformAdapter } from './poki';
import { StandalonePlatformAdapter } from './standalone';
import type { PlatformAdapter, PlatformTarget } from './types';

export type {
  AdLifecycleHandlers,
  DeviceEnvProbe,
  DeviceType,
  InputMode,
  PlatformAdapter,
  PlatformEnvironment,
  PlatformTarget,
  SafeStorage,
} from './types';
export {
  createSafeStorage,
  detectFallbackDeviceType,
  INTERSTITIAL_COOLDOWN_MS,
  normalizeDeviceType,
  resolveInitialInputMode,
  shouldShowRewardedAdButton,
  shouldTriggerInterstitialAd,
} from './types';
export {
  IS_VERCEL_ANALYTICS_ENABLED,
  maybeInitVercelAnalytics,
  sanitizeAnalyticsEvent,
} from './vercelAnalytics';

export function detectPlatformTarget(): PlatformTarget {
  if (typeof window === 'undefined') return 'standalone';
  const w = window as unknown as { PokiSDK?: unknown; CrazyGames?: unknown };
  if (w.PokiSDK) return 'poki';
  if (w.CrazyGames) return 'crazygames';
  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="apex-platform"]')?.getAttribute('content');
    if (meta === 'poki' || meta === 'crazygames') return meta;
  }
  return 'standalone';
}

export function createPlatformAdapter(target?: PlatformTarget): PlatformAdapter {
  const resolved = target ?? detectPlatformTarget();
  switch (resolved) {
    case 'poki':
      return new PokiPlatformAdapter();
    case 'crazygames':
      return new CrazyGamesPlatformAdapter();
    default:
      return new StandalonePlatformAdapter();
  }
}
