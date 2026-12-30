declare const __APEX_VERCEL_ANALYTICS__: boolean | undefined;

export interface AnalyticsBeforeSendEvent {
  readonly type: 'pageview' | 'event';
  readonly url: string;
}

export const IS_VERCEL_ANALYTICS_ENABLED =
  typeof __APEX_VERCEL_ANALYTICS__ !== 'undefined' && __APEX_VERCEL_ANALYTICS__ === true;

/**
 * Strips query parameters and URL fragments before Vercel Analytics sees a pageview,
 * ensuring tokens, emails, player names, or local state never leave the browser.
 * Drops non-pageview custom events as a defense-in-depth guardrail.
 */
export function sanitizeAnalyticsEvent<T extends AnalyticsBeforeSendEvent>(event: T): T | null {
  if (event.type !== 'pageview') return null;
  try {
    const parsed = new URL(event.url, 'https://localhost');
    parsed.search = '';
    parsed.hash = '';
    return { ...event, url: parsed.toString() };
  } catch {
    return null;
  }
}

export interface VercelAnalyticsInitOptions {
  readonly enabled?: boolean;
  readonly isPortalBuild?: boolean;
  readonly loader?: () => Promise<{ readonly inject: (opts?: Record<string, unknown>) => void }>;
}

let initialized = false;

/**
 * Optionally initializes Vercel Web Analytics ONLY on explicitly configured Vercel-hosted builds.
 * Standalone, Poki, CrazyGames, and test-unlock builds eliminate the dynamic import at build time
 * and never emit `/_vercel/insights/*` requests. Any runtime failure is swallowed safely.
 */
export async function maybeInitVercelAnalytics(options?: VercelAnalyticsInitOptions): Promise<boolean> {
  if (initialized) return false;
  const enabled = options?.enabled ?? IS_VERCEL_ANALYTICS_ENABLED;
  if (!enabled || options?.isPortalBuild) return false;
  if (typeof window === 'undefined') return false;
  // Never activate inside Poki/CrazyGames runtime even if a host page injects SDK globals.
  const w = window as unknown as { PokiSDK?: unknown; CrazyGames?: unknown };
  if (w.PokiSDK || w.CrazyGames) return false;
  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="apex-platform"]')?.getAttribute('content');
    const buildMeta = document.querySelector('meta[name="apex-build"]')?.getAttribute('content');
    if (meta === 'poki' || meta === 'crazygames' || buildMeta === 'test-unlock') return false;
  }

  try {
    const load = options?.loader ?? (
      typeof __APEX_VERCEL_ANALYTICS__ !== 'undefined' && __APEX_VERCEL_ANALYTICS__ === true
        ? () => import('@vercel/analytics')
        : null
    );
    if (!load) return false;
    const mod = await load();
    mod.inject({
      mode: 'production',
      beforeSend: sanitizeAnalyticsEvent,
    });
    initialized = true;
    return true;
  } catch {
    return false;
  }
}

export function resetVercelAnalyticsInitForTests(): void {
  initialized = false;
}
