import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  maybeInitVercelAnalytics,
  resetVercelAnalyticsInitForTests,
  sanitizeAnalyticsEvent,
} from '../src/platform/vercelAnalytics';

describe('Optional Vercel Web Analytics gating and privacy', () => {
  afterEach(() => {
    resetVercelAnalyticsInitForTests();
    vi.unstubAllGlobals();
  });

  it('strips query parameters and hashes and blocks non-pageview custom events', () => {
    const pageview = sanitizeAnalyticsEvent({
      type: 'pageview',
      url: 'https://apex-fighter.example.com/play?email=pilot@example.com&name=Ace#save=999',
    });
    expect(pageview).toEqual({
      type: 'pageview',
      url: 'https://apex-fighter.example.com/play',
    });

    const custom = sanitizeAnalyticsEvent({
      type: 'event',
      url: 'https://apex-fighter.example.com/play',
    });
    expect(custom).toBeNull();
  });

  it('stays disabled by default and never loads analytics on standalone/portal/test builds', async () => {
    const loader = vi.fn(async () => ({ inject: vi.fn() }));
    expect(await maybeInitVercelAnalytics({ loader })).toBe(false);
    expect(await maybeInitVercelAnalytics({ enabled: true, isPortalBuild: true, loader })).toBe(false);
    expect(loader).not.toHaveBeenCalled();

    // Even if enabled flag is true, runtime portal globals suppress analytics.
    vi.stubGlobal('window', { PokiSDK: {} });
    expect(await maybeInitVercelAnalytics({ enabled: true, loader })).toBe(false);
    vi.stubGlobal('window', { CrazyGames: {} });
    expect(await maybeInitVercelAnalytics({ enabled: true, loader })).toBe(false);
    expect(loader).not.toHaveBeenCalled();
  });

  it('initializes once when explicitly enabled on non-portal web build and ignores failures', async () => {
    vi.stubGlobal('window', {});
    const inject = vi.fn();
    const loader = vi.fn(async () => ({ inject }));

    expect(await maybeInitVercelAnalytics({ enabled: true, loader })).toBe(true);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(inject).toHaveBeenCalledWith({
      mode: 'production',
      beforeSend: sanitizeAnalyticsEvent,
    });
    // Second call is a no-op.
    expect(await maybeInitVercelAnalytics({ enabled: true, loader })).toBe(false);
    expect(loader).toHaveBeenCalledTimes(1);

    // If analytics is blocked/offline, init returns false without throwing.
    resetVercelAnalyticsInitForTests();
    const failingLoader = vi.fn(async () => { throw new Error('blocked'); });
    expect(await maybeInitVercelAnalytics({ enabled: true, loader: failingLoader })).toBe(false);
  });
});
