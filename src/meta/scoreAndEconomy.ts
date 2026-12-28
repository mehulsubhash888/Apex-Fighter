import type {
  ScoreEvent,
  SortieBreakdown,
  SortieRank,
} from '../../shared/MetaContracts';

export const MAX_PAYOUT_PER_SORTIE = 12_000;
export const MAX_AD_BONUS_PER_SORTIE = 4_000;

/** Strictly clamps arbitrary numeric input to a safe non-negative integer. */
export function sanitizeCredits(value: unknown, cap: number = MAX_PAYOUT_PER_SORTIE): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(Math.floor(cap), Math.floor(value)));
}

export function computeSortieRank(
  totalScore: number,
  completed: boolean,
  remainingHealthPct: number,
): { readonly rank: SortieRank; readonly stars: 0 | 1 | 2 | 3 } {
  if (!completed) {
    if (totalScore >= 1200) return { rank: 'C', stars: 0 };
    return { rank: 'D', stars: 0 };
  }
  if (totalScore >= 4200 && remainingHealthPct >= 65) return { rank: 'S', stars: 3 };
  if (totalScore >= 2600 && remainingHealthPct >= 40) return { rank: 'A', stars: 2 };
  if (totalScore >= 1200) return { rank: 'B', stars: 1 };
  return { rank: 'C', stars: 1 };
}

export function computeValidatedPayout(params: {
  readonly totalScore: number;
  readonly completed: boolean;
  readonly stars: 0 | 1 | 2 | 3;
  readonly isNewPersonalBest: boolean;
}): number {
  const safeScore = sanitizeCredits(params.totalScore, 99_999_999);
  const fromScore = Math.floor(safeScore * 0.16);
  const completionBonus = params.completed ? 250 + params.stars * 120 : 40;
  const bestBonus = params.isNewPersonalBest ? 150 : 0;
  return sanitizeCredits(fromScore + completionBonus + bestBonus, MAX_PAYOUT_PER_SORTIE);
}

export function computeRewardedAdBonus(basePayout: number): number {
  return sanitizeCredits(basePayout, MAX_AD_BONUS_PER_SORTIE);
}

/**
 * Deterministic sortie combat & telemetry tracker.
 * Consumes structured ScoreEvents emitted from SimulationWorld — never scrapes HUD text.
 */
export class SortieScoreTracker {
  public readonly sortieId: string;
  public readonly missionId: string;
  public kills = 0;
  public surfaceStrikes = 0;
  public gatesCleared = 0;
  public shotsFired = 0;
  public shotsHit = 0;
  public killScore = 0;
  public strikeScore = 0;
  public gateScore = 0;
  public comboBonus = 0;
  private readonly events: ScoreEvent[] = [];

  constructor(sortieId: string, missionId: string) {
    this.sortieId = sortieId;
    this.missionId = missionId;
  }

  public get recordedEvents(): readonly ScoreEvent[] {
    return this.events;
  }

  public recordEvent(ev: ScoreEvent): void {
    const safeBase = sanitizeCredits(ev.basePoints, 50_000);
    const safeCombo = Math.max(1, Math.min(8, Math.floor(Number.isFinite(ev.combo) ? ev.combo : 1)));
    const bonus = safeBase * (safeCombo - 1);
    this.events.push({ ...ev, basePoints: safeBase, combo: safeCombo });
    switch (ev.kind) {
      case 'kill':
        this.kills += 1;
        this.killScore += safeBase;
        this.comboBonus += bonus;
        break;
      case 'surface-strike':
        this.surfaceStrikes += 1;
        this.strikeScore += safeBase;
        this.comboBonus += bonus;
        break;
      case 'gate':
        this.gatesCleared += 1;
        this.gateScore += safeBase;
        this.comboBonus += bonus;
        break;
      case 'assist':
        this.killScore += Math.floor(safeBase * 0.5);
        break;
    }
  }

  public recordShotStats(fired: number, hit: number): void {
    this.shotsFired += Math.max(0, Math.floor(Number.isFinite(fired) ? fired : 0));
    this.shotsHit += Math.max(0, Math.floor(Number.isFinite(hit) ? hit : 0));
  }

  public finalize(params: {
    readonly completed: boolean;
    readonly elapsedSec: number;
    readonly remainingHealthPct: number;
    readonly previousBestScore: number;
  }): SortieBreakdown {
    const safeElapsed = Math.max(0, Number.isFinite(params.elapsedSec) ? params.elapsedSec : 0);
    const safeHp = Math.max(0, Math.min(100, Number.isFinite(params.remainingHealthPct) ? params.remainingHealthPct : 0));
    const clampedHits = Math.min(this.shotsFired, this.shotsHit);
    const accuracyRatio = this.shotsFired > 0 ? clampedHits / this.shotsFired : 0;

    const accuracyBonus = this.shotsFired >= 5 ? Math.round(accuracyRatio * 400) : 0;
    const timeBonus = params.completed ? Math.round(Math.max(0, 180 - safeElapsed) * 3.5) : 0;
    const damageBonus = params.completed ? Math.round(safeHp * 6) : 0;
    const totalScore =
      this.killScore +
      this.strikeScore +
      this.gateScore +
      this.comboBonus +
      accuracyBonus +
      timeBonus +
      damageBonus;

    const { rank, stars } = computeSortieRank(totalScore, params.completed, safeHp);
    const isNewPersonalBest = totalScore > sanitizeCredits(params.previousBestScore, 99_999_999);
    const validatedPayout = computeValidatedPayout({
      totalScore,
      completed: params.completed,
      stars,
      isNewPersonalBest,
    });

    return {
      sortieId: this.sortieId,
      missionId: this.missionId,
      completed: params.completed,
      kills: this.kills,
      surfaceStrikes: this.surfaceStrikes,
      gatesCleared: this.gatesCleared,
      shotsFired: this.shotsFired,
      shotsHit: clampedHits,
      accuracyRatio,
      elapsedSec: safeElapsed,
      remainingHealthPct: safeHp,
      killScore: this.killScore,
      strikeScore: this.strikeScore,
      gateScore: this.gateScore,
      comboBonus: this.comboBonus,
      accuracyBonus,
      timeBonus,
      damageBonus,
      totalScore,
      rank,
      stars,
      isNewPersonalBest,
      validatedPayout,
    };
  }
}
