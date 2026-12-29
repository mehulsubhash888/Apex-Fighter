import type { SortieBreakdown } from '../../shared/MetaContracts';

export interface SkillChallengeSpec {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly rewardCredits: number;
  readonly evaluate: (breakdown: SortieBreakdown) => boolean;
}

/**
 * Self-paced, non-coercive skill challenges tied strictly to real sortie telemetry.
 * Zero timers, zero countdowns, zero streak loss, zero fake urgency.
 */
export const SKILL_CHALLENGES: readonly SkillChallengeSpec[] = [
  {
    id: 'clean-skies',
    title: 'Clean Skies',
    description: 'Complete any mission with at least 70% hull remaining',
    rewardCredits: 200,
    evaluate: (b) => b.completed && b.remainingHealthPct >= 70,
  },
  {
    id: 'sharp-shooter',
    title: 'Sharp Shooter',
    description: 'Land 35% or more of your shots (min 10 shots fired)',
    rewardCredits: 225,
    evaluate: (b) => b.shotsFired >= 10 && b.accuracyRatio >= 0.35,
  },
  {
    id: 'ace-hunter',
    title: 'Ace Hunter',
    description: 'Destroy 3 or more targets in a single sortie',
    rewardCredits: 250,
    evaluate: (b) => b.kills + b.surfaceStrikes >= 3,
  },
  {
    id: 'rapid-strike',
    title: 'Rapid Strike',
    description: 'Clear any mission in under 90 seconds',
    rewardCredits: 300,
    evaluate: (b) => b.completed && b.elapsedSec > 0 && b.elapsedSec < 90,
  },
] as const;

export function evaluateNewlyCompletedChallenges(
  breakdown: SortieBreakdown,
  alreadyCompletedIds: readonly string[],
): SkillChallengeSpec[] {
  const done = new Set(alreadyCompletedIds);
  const newly: SkillChallengeSpec[] = [];
  for (const ch of SKILL_CHALLENGES) {
    if (done.has(ch.id)) continue;
    if (ch.evaluate(breakdown)) newly.push(ch);
  }
  return newly;
}
