import type { QualityTier } from '../../shared/QualityTier';
import { createSafeStorage, type PlatformAdapter, type SafeStorage } from './types';

interface PokiSdkLike {
  init?(): Promise<void>;
  gameplayStart?(): void;
  gameplayStop?(): void;
  commercialBreak?(): Promise<void>;
  rewardedBreak?(): Promise<boolean>;
}

/**
 * Isolated Poki SDK lifecycle adapter stub.
 * Safely degrades to no-ops when window.PokiSDK is not injected (no external script fetches).
 */
export class PokiPlatformAdapter implements PlatformAdapter {
  public readonly target = 'poki' as const;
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

  private getSdk(): PokiSdkLike | null {
    if (typeof window === 'undefined') return null;
    return (window as unknown as { PokiSDK?: PokiSdkLike }).PokiSDK ?? null;
  }

  public async init(): Promise<void> {
    try {
      await this.getSdk()?.init?.();
    } catch {
      // Ad-blockers or offline sandboxes must never block boot.
    }
  }

  public gameplayStart(): void {
    if (this.active) return; // Guard against double fires.
    this.active = true;
    this.startCalls += 1;
    try {
      this.getSdk()?.gameplayStart?.();
    } catch {
      // Swallow SDK errors outside platform host.
    }
  }

  public gameplayStop(): void {
    if (!this.active) return;
    this.active = false;
    this.stopCalls += 1;
    try {
      this.getSdk()?.gameplayStop?.();
    } catch {
      // Swallow SDK errors outside platform host.
    }
  }

  public happyTime(): void {
    // Poki does not use a happyTime hook.
  }

  public async showInterstitialAd(): Promise<boolean> {
    const sdk = this.getSdk();
    if (!sdk?.commercialBreak) return false;
    this.gameplayStop();
    try {
      await sdk.commercialBreak();
      return true;
    } catch {
      return false;
    }
  }

  public async showRewardedAd(): Promise<boolean> {
    const sdk = this.getSdk();
    if (!sdk?.rewardedBreak) return false;
    this.gameplayStop();
    try {
      return Boolean(await sdk.rewardedBreak());
    } catch {
      return false;
    }
  }

  public dispose(): void {
    this.gameplayStop();
  }
}
