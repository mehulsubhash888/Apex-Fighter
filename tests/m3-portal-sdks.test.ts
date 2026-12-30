import { afterEach, describe, expect, it, vi } from 'vitest';
import { JetAudioEngine } from '../src/audio/jetAudio';
import { CrazyGamesPlatformAdapter } from '../src/platform/crazygames';
import {
  INTERSTITIAL_COOLDOWN_MS,
  shouldShowRewardedAdButton,
  shouldTriggerInterstitialAd,
} from '../src/platform/index';
import { PokiPlatformAdapter } from '../src/platform/poki';
import { StandalonePlatformAdapter } from '../src/platform/standalone';

const originalWindow = globalThis.window;

afterEach(() => {
  if (originalWindow === undefined) {
    // @ts-expect-error clean mock global window in Node vitest environment
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
});

describe('M3.5 Poki & CrazyGames SDK adapters, ad policy, and audio mute separation', () => {
  it('enforces safe interstitial cooldown, first-sortie gate, and standalone opt-out', () => {
    expect(shouldTriggerInterstitialAd({
      target: 'standalone',
      environment: 'standalone',
      sortiesEndedCount: 3,
      lastInterstitialMs: 0,
      nowMs: 200_000,
    })).toBe(false);

    expect(shouldTriggerInterstitialAd({
      target: 'crazygames',
      environment: 'disabled',
      sortiesEndedCount: 3,
      lastInterstitialMs: 0,
      nowMs: 200_000,
    })).toBe(false);

    expect(shouldTriggerInterstitialAd({
      target: 'poki',
      environment: 'poki',
      sortiesEndedCount: 0,
      lastInterstitialMs: 0,
      nowMs: 200_000,
    })).toBe(false);

    expect(shouldTriggerInterstitialAd({
      target: 'poki',
      environment: 'poki',
      sortiesEndedCount: 1,
      lastInterstitialMs: 100_000,
      nowMs: 100_000 + INTERSTITIAL_COOLDOWN_MS - 1,
    })).toBe(false);

    expect(shouldTriggerInterstitialAd({
      target: 'poki',
      environment: 'poki',
      sortiesEndedCount: 1,
      lastInterstitialMs: 100_000,
      nowMs: 100_000 + INTERSTITIAL_COOLDOWN_MS,
    })).toBe(true);

    // Rewarded ad button stays hidden on standalone, Basic Launch (disabled), or blocked SDK.
    expect(shouldShowRewardedAdButton('standalone', 'standalone')).toBe(false);
    expect(shouldShowRewardedAdButton('crazygames', 'disabled')).toBe(false);
    expect(shouldShowRewardedAdButton('poki', 'unavailable')).toBe(false);
    expect(shouldShowRewardedAdButton('crazygames', 'local')).toBe(true);
    expect(shouldShowRewardedAdButton('crazygames', 'crazygames')).toBe(true);
    expect(shouldShowRewardedAdButton('poki', 'poki')).toBe(true);
  });

  it('handles Poki SDK v2 success, errors, loadingFinished idempotence, and ad mute callbacks', async () => {
    const events: string[] = [];
    const mockPoki = {
      init: vi.fn(async () => { throw new Error('adblock'); }),
      gameLoadingFinished: vi.fn(() => { events.push('loadingFinished'); }),
      gameplayStart: vi.fn(() => { events.push('gameplayStart'); }),
      gameplayStop: vi.fn(() => { events.push('gameplayStop'); }),
      commercialBreak: vi.fn(async (onStart?: () => void) => {
        onStart?.();
        events.push('commercialBreak');
      }),
      rewardedBreak: vi.fn(async (onStart?: () => void) => {
        onStart?.();
        events.push('rewardedBreak');
        return true;
      }),
    };
    globalThis.window = { PokiSDK: mockPoki } as unknown as Window & typeof globalThis;

    const adapter = new PokiPlatformAdapter(null);
    adapter.setAdLifecycleHandlers({
      onAdStart: () => events.push('onAdStart'),
      onAdEnd: () => events.push('onAdEnd'),
    });

    await expect(adapter.init()).resolves.toBeUndefined();
    adapter.loadingFinished();
    adapter.loadingFinished();
    expect(mockPoki.gameLoadingFinished).toHaveBeenCalledTimes(1);

    adapter.gameplayStart();
    adapter.gameplayStart();
    expect(adapter.startCalls).toBe(1);

    expect(await adapter.showInterstitialAd()).toBe(true);
    expect(events).toContain('gameplayStop');
    expect(events.filter((e) => e === 'onAdStart').length).toBe(1);
    expect(events.filter((e) => e === 'onAdEnd').length).toBe(1);

    expect(await adapter.showRewardedAd()).toBe(true);
    expect(events.filter((e) => e === 'onAdStart').length).toBe(2);
    expect(events.filter((e) => e === 'onAdEnd').length).toBe(2);
  });

  it('handles CrazyGames SDK v3 environment, disabled state, adStarted/adFinished/adError', async () => {
    const events: string[] = [];
    let shouldFail = false;
    const mockCg = {
      environment: 'crazygames' as 'local' | 'crazygames' | 'disabled',
      init: vi.fn(async () => {}),
      game: {
        loadingStart: vi.fn(() => events.push('loadingStart')),
        loadingStop: vi.fn(() => events.push('loadingStop')),
        gameplayStart: vi.fn(() => events.push('gameplayStart')),
        gameplayStop: vi.fn(() => events.push('gameplayStop')),
        happytime: vi.fn(() => events.push('happytime')),
      },
      ad: {
        requestAd: vi.fn((_type: 'midgame' | 'rewarded', cbs?: { adStarted?: () => void; adFinished?: () => void; adError?: () => void }) => {
          cbs?.adStarted?.();
          if (shouldFail) cbs?.adError?.();
          else cbs?.adFinished?.();
        }),
      },
    };
    globalThis.window = { CrazyGames: { SDK: mockCg } } as unknown as Window & typeof globalThis;

    const adapter = new CrazyGamesPlatformAdapter(null);
    adapter.setAdLifecycleHandlers({
      onAdStart: () => events.push('onAdStart'),
      onAdEnd: () => events.push('onAdEnd'),
    });

    await adapter.init();
    expect(adapter.environment).toBe('crazygames');
    adapter.loadingStart();
    adapter.loadingStart();
    adapter.loadingFinished();
    adapter.loadingFinished();
    expect(mockCg.game.loadingStart).toHaveBeenCalledTimes(1);
    expect(mockCg.game.loadingStop).toHaveBeenCalledTimes(1);

    adapter.gameplayStart();
    expect(await adapter.showInterstitialAd()).toBe(true);
    expect(events).toContain('onAdStart');
    expect(events).toContain('onAdEnd');

    shouldFail = true;
    expect(await adapter.showRewardedAd()).toBe(false);
    expect(events.filter((e) => e === 'onAdEnd').length).toBe(2);

    mockCg.environment = 'disabled';
    expect(adapter.environment).toBe('disabled');
    expect(await adapter.showInterstitialAd()).toBe(false);
  });

  it('keeps Standalone zero-network and separates system mute from user mute', async () => {
    const standalone = new StandalonePlatformAdapter(null);
    standalone.loadingStart();
    standalone.loadingFinished();
    expect(standalone.environment).toBe('standalone');
    expect(standalone.recommendedQuality).toBe('cinema');
    expect(await standalone.showInterstitialAd()).toBe(false);
    expect(await standalone.showRewardedAd()).toBe(false);

    const audio = new JetAudioEngine();
    expect(audio.isEffectivelyMuted).toBe(false);
    audio.setSystemMuted(true);
    expect(audio.muted).toBe(false);
    expect(audio.isEffectivelyMuted).toBe(true);
    audio.setSystemMuted(false);
    expect(audio.isEffectivelyMuted).toBe(false);

    // User manually mutes; ad ending must NOT unmute user!
    audio.muted = true;
    audio.setSystemMuted(true);
    audio.setSystemMuted(false);
    expect(audio.muted).toBe(true);
    expect(audio.isEffectivelyMuted).toBe(true);
  });
});
