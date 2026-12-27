import type { QualityTier } from '../../shared/QualityTier';
import { createSafeStorage, type PlatformAdapter, type SafeStorage } from './types';

interface CrazyGamesSdkV3Like {
  init?(): Promise<void>;
  game?: {
    gameplayStart?(): void;
    gameplayStop?(): void;
    happytime?(): void;
  };
  ad?: {
    requestAd?(type: 'midgame' | 'rewarded', callbacks?: { adFinished?: () => void; adError?: () => void }): void;
  };
}

/**
 * Isolated CrazyGames SDK v3 lifecycle adapter stub.
 * Zero external requests; no-ops cleanly during Basic Launch (no SDK injected).
 */
export class CrazyGamesPlatformAdapter implements PlatformAdapter {
  public readonly target = 'crazygames' as const;
  public readonly recommendedQuality: QualityTier = 'standard';
  public readonly storage: SafeStorage;
  private active = false;
  public startCalls = 0;
  public stopCalls = 0;

  constructor(storage?: Storage | null) {
    this.storage = createSafeStorage(storage);
  }

  public get isGameplayActive(): boolean {
    return this.active;
  }

  private getSdk(): CrazyGamesSdkV3Like | null {
    if (typeof window === 'undefined') return null;
    return (window as unknown as { CrazyGames?: { SDK?: CrazyGamesSdkV3Like } }).CrazyGames?.SDK ?? null;
  }

  public async init(): Promise<void> {
    try {
      await this.getSdk()?.init?.();
    } catch {
      // Never block game boot on SDK init failure.
    }
  }

  public gameplayStart(): void {
    if (this.active) return; // Guard against double fires.
    this.active = true;
    this.startCalls += 1;
    try {
      this.getSdk()?.game?.gameplayStart?.();
    } catch {
      // Ignore outside portal host.
    }
  }

  public gameplayStop(): void {
    if (!this.active) return;
    this.active = false;
    this.stopCalls += 1;
    try {
      this.getSdk()?.game?.gameplayStop?.();
    } catch {
      // Ignore outside portal host.
    }
  }

  public happyTime(): void {
    try {
      this.getSdk()?.game?.happytime?.();
    } catch {
      // Ignore outside portal host.
    }
  }

  private requestAd(type: 'midgame' | 'rewarded'): Promise<boolean> {
    const sdk = this.getSdk();
    if (!sdk?.ad?.requestAd) return Promise.resolve(false);
    this.gameplayStop();
    return new Promise((resolve) => {
      try {
        sdk.ad?.requestAd?.(type, {
          adFinished: () => resolve(true),
          adError: () => resolve(false),
        });
      } catch {
        resolve(false);
      }
    });
  }

  public showInterstitialAd(): Promise<boolean> {
    return this.requestAd('midgame');
  }

  public showRewardedAd(): Promise<boolean> {
    return this.requestAd('rewarded');
  }

  public dispose(): void {
    this.gameplayStop();
  }
}
