import type { QualityTier } from '../../shared/QualityTier';

const TIER_ORDER: readonly QualityTier[] = ['portal-fast', 'standard', 'cinema'];

export interface AutoQualityConfig {
  /** Minimum unpaused, visible flight time before measuring (s). */
  readonly warmupSec?: number;
  /** Minimum frames in the rolling buffer before evaluating. */
  readonly minSamples?: number;
  /** Ignore single pauses/tab-switches larger than this (ms). */
  readonly maxSampleMs?: number;
  /** Average frame time above which frames count as sustained slow (ms). */
  readonly downgradeThresholdMs?: number;
  /** Sustained slow duration required before stepping down one tier (s). */
  readonly downgradeSustainSec?: number;
  /** Average frame time below which recovery toward ceiling is allowed (ms). */
  readonly upgradeThresholdMs?: number;
  /** Sustained fast duration required before stepping back up one tier (s). */
  readonly upgradeSustainSec?: number;
  /** Minimum delay between automatic quality switches (s). */
  readonly cooldownSec?: number;
}

export interface AutoQualitySample {
  readonly rawDtSec: number;
  readonly active: boolean;
  readonly currentTier: QualityTier;
}

export interface AutoQualityDecision {
  readonly nextTier: QualityTier;
  readonly direction: 'down' | 'up';
  readonly avgFrameMs: number;
}

/**
 * Hysteresis-guarded automatic graphics quality governor.
 * Measures sustained frame pacing during active flight only, steps down one tier
 * at a time when frames stay slow, avoids rapid switching, and never exceeds the
 * player's baseline ceiling tier. Never modifies simulation `FIXED_DT_SEC`.
 */
export class AutoQualityGovernor {
  public enabled: boolean;
  public ceilingTier: QualityTier;

  private readonly warmupSec: number;
  private readonly minSamples: number;
  private readonly maxSampleMs: number;
  private readonly downgradeThresholdMs: number;
  private readonly downgradeSustainSec: number;
  private readonly upgradeThresholdMs: number;
  private readonly upgradeSustainSec: number;
  private readonly cooldownDurationSec: number;

  private readonly ring = new Float64Array(60);
  private writeIdx = 0;
  private sampleCount = 0;
  private activeElapsedSec = 0;
  private slowAccumSec = 0;
  private fastAccumSec = 0;
  private cooldownRemainingSec = 0;

  constructor(initialCeiling: QualityTier, enabled = true, config?: AutoQualityConfig) {
    this.ceilingTier = initialCeiling;
    this.enabled = enabled;
    this.warmupSec = config?.warmupSec ?? 3.0;
    this.minSamples = config?.minSamples ?? 24;
    this.maxSampleMs = config?.maxSampleMs ?? 250;
    this.downgradeThresholdMs = config?.downgradeThresholdMs ?? 38;
    this.downgradeSustainSec = config?.downgradeSustainSec ?? 4.0;
    this.upgradeThresholdMs = config?.upgradeThresholdMs ?? 16.5;
    this.upgradeSustainSec = config?.upgradeSustainSec ?? 22.0;
    this.cooldownDurationSec = config?.cooldownSec ?? 12.0;
  }

  public get averageFrameMs(): number {
    if (this.sampleCount === 0) return 0;
    let sum = 0;
    for (let i = 0; i < this.sampleCount; i++) {
      sum += this.ring[i] ?? 0;
    }
    return sum / this.sampleCount;
  }

  public reset(newCeiling?: QualityTier): void {
    if (newCeiling) this.ceilingTier = newCeiling;
    this.writeIdx = 0;
    this.sampleCount = 0;
    this.activeElapsedSec = 0;
    this.slowAccumSec = 0;
    this.fastAccumSec = 0;
    this.cooldownRemainingSec = 0;
  }

  public clearWindow(): void {
    this.writeIdx = 0;
    this.sampleCount = 0;
    this.slowAccumSec = 0;
    this.fastAccumSec = 0;
  }

  public update(sample: AutoQualitySample): AutoQualityDecision | null {
    if (!this.enabled || !sample.active) {
      this.slowAccumSec = 0;
      this.fastAccumSec = 0;
      return null;
    }
    const rawMs = sample.rawDtSec * 1000;
    if (!Number.isFinite(rawMs) || rawMs <= 0 || rawMs > this.maxSampleMs) {
      return null;
    }

    this.activeElapsedSec += sample.rawDtSec;
    if (this.cooldownRemainingSec > 0) {
      this.cooldownRemainingSec = Math.max(0, this.cooldownRemainingSec - sample.rawDtSec);
    }

    this.ring[this.writeIdx] = rawMs;
    this.writeIdx = (this.writeIdx + 1) % this.ring.length;
    if (this.sampleCount < this.ring.length) this.sampleCount += 1;

    if (
      this.activeElapsedSec < this.warmupSec ||
      this.sampleCount < this.minSamples ||
      this.cooldownRemainingSec > 0
    ) {
      return null;
    }

    const avgMs = this.averageFrameMs;
    const curIdx = TIER_ORDER.indexOf(sample.currentTier);
    const ceilIdx = TIER_ORDER.indexOf(this.ceilingTier);
    if (curIdx < 0 || ceilIdx < 0) return null;

    if (avgMs > this.downgradeThresholdMs && curIdx > 0) {
      this.slowAccumSec += sample.rawDtSec;
      this.fastAccumSec = 0;
      if (this.slowAccumSec >= this.downgradeSustainSec) {
        const nextTier = TIER_ORDER[curIdx - 1]!;
        this.clearWindow();
        this.cooldownRemainingSec = this.cooldownDurationSec;
        return { nextTier, direction: 'down', avgFrameMs: avgMs };
      }
      return null;
    }

    if (avgMs < this.upgradeThresholdMs && curIdx < ceilIdx) {
      this.fastAccumSec += sample.rawDtSec;
      this.slowAccumSec = 0;
      if (this.fastAccumSec >= this.upgradeSustainSec) {
        const nextTier = TIER_ORDER[curIdx + 1]!;
        this.clearWindow();
        this.cooldownRemainingSec = this.cooldownDurationSec * 1.5;
        return { nextTier, direction: 'up', avgFrameMs: avgMs };
      }
      return null;
    }

    // Healthy band: decay accumulators slowly so brief spikes never trigger switching.
    this.slowAccumSec = Math.max(0, this.slowAccumSec - sample.rawDtSec * 0.5);
    this.fastAccumSec = Math.max(0, this.fastAccumSec - sample.rawDtSec * 0.5);
    return null;
  }
}
