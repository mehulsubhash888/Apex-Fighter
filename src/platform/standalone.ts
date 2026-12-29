import type { QualityTier } from '../../shared/QualityTier';
import {
  createSafeStorage,
  detectFallbackDeviceType,
  type AdLifecycleHandlers,
  type DeviceType,
  type PlatformAdapter,
  type SafeStorage,
} from './types';

/** Zero-dependency standalone local adapter (no SDK calls, no external network traffic). */
export class StandalonePlatformAdapter implements PlatformAdapter {
  public readonly target = 'standalone' as const;
  public readonly environment = 'standalone' as const;
  public readonly recommendedQuality: QualityTier = 'cinema';
  public readonly storage: SafeStorage;
  public deviceType: DeviceType = 'desktop';
  private active = false;
  public startCount = 0;
  public stopCount = 0;
  public loadingStarted = 0;
  public loadingFinishedCount = 0;

  constructor(storage?: Storage | null) {
    this.storage = createSafeStorage(storage);
  }

  public get isGameplayActive(): boolean {
    return this.active;
  }

  public async init(): Promise<void> {
    this.deviceType = detectFallbackDeviceType();
  }

  public setAdLifecycleHandlers(_handlers: AdLifecycleHandlers): void {
    // No ads in standalone mode.
  }

  public loadingStart(): void {
    this.loadingStarted += 1;
  }

  public loadingFinished(): void {
    this.loadingFinishedCount += 1;
  }

  public gameplayStart(): void {
    if (this.active) return;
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
