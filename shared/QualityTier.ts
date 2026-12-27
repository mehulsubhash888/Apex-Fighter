/**
 * Shared rendering & simulation quality profile targeting portal and desktop devices.
 * - 'portal-fast': Mobile/Chromebook/WebGL2 fallback tier (cheap shafts, lower shadow/ring budgets).
 * - 'standard':    Balanced desktop WebGPU/WebGL2 default (soft shadows, bloom, medium shafts).
 * - 'cinema':      High-end desktop WebGPU tier (full PCF shadows, high shaft steps, dense forest).
 */
export type QualityTier = 'portal-fast' | 'standard' | 'cinema';

export const QUALITY_TIERS: readonly QualityTier[] = [
  'portal-fast',
  'standard',
  'cinema',
] as const;

export interface QualityTierBudget {
  readonly shaftSteps: number;
  readonly ringCount: number;
  readonly shadowMapSize: 0 | 1024 | 2048;
  readonly bloomEnabled: boolean;
  readonly maxForestInstances: number;
}

export const QUALITY_TIER_BUDGETS: Record<QualityTier, QualityTierBudget> = {
  'portal-fast': {
    shaftSteps: 0,
    ringCount: 3,
    shadowMapSize: 0,
    bloomEnabled: false,
    maxForestInstances: 800,
  },
  standard: {
    shaftSteps: 10,
    ringCount: 4,
    shadowMapSize: 1024,
    bloomEnabled: true,
    maxForestInstances: 2600,
  },
  cinema: {
    shaftSteps: 18,
    ringCount: 4,
    shadowMapSize: 2048,
    bloomEnabled: true,
    maxForestInstances: 5200,
  },
};
