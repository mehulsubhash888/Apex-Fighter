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

interface CrazyGamesSdkV3Like {
  environment?: 'local' | 'crazygames' | 'disabled';
  init?(): Promise<void>;
  user?: {
    systemInfo?: { device?: { type?: string } };
    getSystemInfo?(): Promise<{ device?: { type?: string } }>;
  };
  game?: {
    loadingStart?(): void;
    loadingStop?(): void;
    gameplayStart?(): void;
    gameplayStop?(): void;
    happytime?(): void;
  };
  ad?: {
    requestAd?(
      type: 'midgame' | 'rewarded',
      callbacks?: {
        adStarted?: () => void;
        adFinished?: () => void;
        adError?: (error?: unknown, errorData?: unknown) => void;
      },
    ): void;
  };
}

/**
 * Isolated CrazyGames HTML5 SDK v3 lifecycle adapter.
 * Official script URL (injected strictly in `--mode crazygames` builds):
 *   https://sdk.crazygames.com/crazygames-sdk-v3.js
 * Zero external requests in standalone/default builds.
 */
export class CrazyGamesPlatformAdapter implements PlatformAdapter {
  public readonly target = 'crazygames' as const;
  public readonly recommendedQuality: QualityTier = 'standard';
  public readonly storage: SafeStorage;
  public deviceType: DeviceType = 'desktop';
  private active = false;
  private loadingStarted = false;
  private loadingStopped = false;
  private adHandlers: AdLifecycleHandlers = {};
  public startCalls = 0;
  public stopCalls = 0;
  public loadingStartCalls = 0;
  public loadingStopCalls = 0;

  constructor(storage?: Storage | null) {
    this.storage = createSafeStorage(storage);
  }

  public get environment(): PlatformEnvironment {
    const sdk = this.getSdk();
    if (!sdk) return 'unavailable';
    if (sdk.environment === 'local' || sdk.environment === 'crazygames' || sdk.environment === 'disabled') {
      return sdk.environment;
    }
    return 'local';
  }

  public get isGameplayActive(): boolean {
    return this.active;
  }

  public setAdLifecycleHandlers(handlers: AdLifecycleHandlers): void {
    this.adHandlers = handlers;
  }

  private getSdk(): CrazyGamesSdkV3Like | null {
    if (typeof window === 'undefined') return null;
    return (window as unknown as { CrazyGames?: { SDK?: CrazyGamesSdkV3Like } }).CrazyGames?.SDK ?? null;
  }

  public async init(): Promise<void> {
    const sdk = this.getSdk();
    try {
      await sdk?.init?.();
    } catch {
      // Never block game boot on SDK init failure.
    }
    try {
      let rawType: unknown = sdk?.user?.systemInfo?.device?.type;
      if (!normalizeDeviceType(rawType) && sdk?.user?.getSystemInfo) {
        const info = await sdk.user.getSystemInfo();
        rawType = info?.device?.type;
      }
      this.deviceType = normalizeDeviceType(rawType) ?? detectFallbackDeviceType();
    } catch {
      this.deviceType = detectFallbackDeviceType();
    }
  }

  public loadingStart(): void {
    if (this.loadingStarted) return;
    this.loadingStarted = true;
    this.loadingStartCalls += 1;
    try {
      this.getSdk()?.game?.loadingStart?.();
    } catch {
      // Ignore outside portal host.
    }
  }

  public loadingFinished(): void {
    if (this.loadingStopped) return;
    this.loadingStopped = true;
    this.loadingStopCalls += 1;
    try {
      this.getSdk()?.game?.loadingStop?.();
    } catch {
      // Ignore outside portal host.
    }
  }

  public gameplayStart(): void {
    if (this.active) return;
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
    if (!sdk?.ad?.requestAd || sdk.environment === 'disabled') return Promise.resolve(false);
    this.gameplayStop();
    let adStartFired = false;
    let settled = false;
    const fireStart = () => {
      if (adStartFired) return;
      adStartFired = true;
      this.adHandlers.onAdStart?.();
    };
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        this.adHandlers.onAdEnd?.();
        resolve(ok);
      };
      try {
        sdk.ad?.requestAd?.(type, {
          adStarted: fireStart,
          adFinished: () => finish(true),
          adError: () => finish(false),
        });
      } catch {
        finish(false);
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
