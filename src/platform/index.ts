import { CrazyGamesPlatformAdapter } from './crazygames';
import { PokiPlatformAdapter } from './poki';
import { StandalonePlatformAdapter } from './standalone';
import type { PlatformAdapter, PlatformTarget } from './types';

export type { PlatformAdapter, PlatformTarget, SafeStorage } from './types';
export { createSafeStorage } from './types';

export function detectPlatformTarget(): PlatformTarget {
  if (typeof window === 'undefined') return 'standalone';
  const w = window as unknown as { PokiSDK?: unknown; CrazyGames?: unknown };
  if (w.PokiSDK) return 'poki';
  if (w.CrazyGames) return 'crazygames';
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
