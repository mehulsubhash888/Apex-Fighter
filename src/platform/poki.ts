import type { QualityTier } from '../../shared/QualityTier';
import {
  createSafeStorage,
  detectFallbackDeviceType,
  normalizeDeviceType,
  type AdLifecycleHandlers,
  type DeviceType,
  type PlatformAdapter,
  type PlatformEnvironment,
  type SafeStorage,
} from './types';

interface PokiSdkLike {
  init?(): Promise<void>;
  getDeviceInfo?(): { category?: string };
  gameLoadingFinished?(): void;
  gameplayStart?(): void;
  gameplayStop?(): void;
  commercialBreak?(onStart?: () => void): Promise<void>;
  rewardedBreak?(onStart?: () => void): Promise<boolean>;
}

/**
 * Isolated Poki SDK v2 lifecycle adapter.
 * Official script URL (injected strictly in `--mode poki` builds):
 *   https://game-cdn.poki.com/scripts/v2/poki-sdk.js
 * Safely degrades to no-ops when window.PokiSDK is absent or blocked.
 */
export class PokiPlatformAdapter implements PlatformAdapter {
  public readonly target = 'poki' as const;
  public readonly recommendedQuality: QualityTier = 'standard';
  public readonly storage: SafeStorage;
  public deviceType: DeviceType = 'desktop';
  private active = false;
  private loadingDone = false;
  private adHandlers: AdLifecycleHandlers = {};
  public startCalls = 0;
  public stopCalls = 0;
  public loadingFinishedCalls = 0;

  constructor(storage?: Storage | null) {
    this.storage = createSafeStorage(storage);
  }

  public get environment(): PlatformEnvironment {
    return this.getSdk() ? 'poki' : 'unavailable';
  }

  public get isGameplayActive(): boolean {
    return this.active;
  }

  public setAdLifecycleHandlers(handlers: AdLifecycleHandlers): void {
    this.adHandlers = handlers;
  }

  private getSdk(): PokiSdkLike | null {
    if (typeof window === 'undefined') return null;
    return (window as unknown as { PokiSDK?: PokiSdkLike }).PokiSDK ?? null;
  }

  public async init(): Promise<void> {
    const sdk = this.getSdk();
    try {
      await sdk?.init?.();
    } catch {
      // Ad-blockers or offline sandboxes must never block boot.
    }
    try {
      const cat = typeof sdk?.getDeviceInfo === 'function'
        ? normalizeDeviceType(sdk.getDeviceInfo()?.category)
        : null;
      this.deviceType = cat ?? detectFallbackDeviceType();
    } catch {
      this.deviceType = detectFallbackDeviceType();
    }
  }

  public loadingStart(): void {
    // Poki SDK v2 tracks gameLoadingFinished() on ready; start is a safe no-op.
  }

  public loadingFinished(): void {
    if (this.loadingDone) return;
    this.loadingDone = true;
    this.loadingFinishedCalls += 1;
    try {
      this.getSdk()?.gameLoadingFinished?.();
    } catch {
      // Ignore outside portal host.
    }
  }

  public gameplayStart(): void {
    if (this.active) return;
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
    // Poki SDK v2 does not define a happyTime hook.
  }

  public async showInterstitialAd(): Promise<boolean> {
    const sdk = this.getSdk();
    if (!sdk?.commercialBreak) return false;
    this.gameplayStop();
    let started = false;
    const notifyStart = () => {
      if (started) return;
      started = true;
      this.adHandlers.onAdStart?.();
    };
    notifyStart();
    try {
      await sdk.commercialBreak(notifyStart);
      return true;
    } catch {
      return false;
    } finally {
      this.adHandlers.onAdEnd?.();
    }
  }

  public async showRewardedAd(): Promise<boolean> {
    const sdk = this.getSdk();
    if (!sdk?.rewardedBreak) return false;
    this.gameplayStop();
    let started = false;
    const notifyStart = () => {
      if (started) return;
      started = true;
      this.adHandlers.onAdStart?.();
    };
    notifyStart();
    try {
      return Boolean(await sdk.rewardedBreak(notifyStart));
    } catch {
      return false;
    } finally {
      this.adHandlers.onAdEnd?.();
    }
  }

  public dispose(): void {
    this.gameplayStop();
  }
}
