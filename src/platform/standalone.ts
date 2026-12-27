import type { QualityTier } from '../../shared/QualityTier';
import { createSafeStorage, type PlatformAdapter, type SafeStorage } from './types';

/** Zero-dependency standalone local adapter (no SDK calls, no external network traffic). */
export class StandalonePlatformAdapter implements PlatformAdapter {
  public readonly target = 'standalone' as const;
  public readonly recommendedQuality: QualityTier = 'cinema';
  public readonly storage: SafeStorage;
  private active = false;
  public startCount = 0;
  public stopCount = 0;

  constructor(storage?: Storage | null) {
    this.storage = createSafeStorage(storage);
  }

  public get isGameplayActive(): boolean {
    return this.active;
  }

  public async init(): Promise<void> {
    // Nothing to load in standalone mode.
  }

  public gameplayStart(): void {
    if (this.active) return; // Idempotent: prevent double fires.
    this.active = true;
    this.startCount += 1;
  }

  public gameplayStop(): void {
    if (!this.active) return;
    this.active = false;
    this.stopCount += 1;
  }

  public happyTime(): void {
    // No-op in standalone mode.
  }

  public async showInterstitialAd(): Promise<boolean> {
    return false;
  }

  public async showRewardedAd(): Promise<boolean> {
    return false;
  }

  public dispose(): void {
    this.gameplayStop();
  }
}
