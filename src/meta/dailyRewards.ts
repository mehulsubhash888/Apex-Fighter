import type {
  DailyClaimRejectReason,
  DailyRewardState,
  DailyRewardStatus,
} from '../../shared/MetaContracts';

export const MS_PER_UTC_DAY = 86_400_000;

/** 7-day escalating UTC login bonus schedule (credits). */
export const DAILY_REWARD_SCHEDULE: readonly number[] = [
  150, 225, 300, 425, 575, 800, 1200,
] as const;

export function toUtcDayIndex(timestampMs: number): number {
  if (!Number.isFinite(timestampMs) || timestampMs < 0) return 0;
  return Math.floor(timestampMs / MS_PER_UTC_DAY);
}

/**
 * Pure UTC day-boundary streak evaluation with clock-skew & double-claim protection.
 * Zero side effects; safe across incognito/portal timezones.
 */
export function getDailyRewardStatus(
  state: DailyRewardState,
  nowMs: number,
): DailyRewardStatus {
  const safeNow = Number.isFinite(nowMs) && nowMs >= 0 ? Math.floor(nowMs) : state.lastSeenTimestampMs;
  const todayDay = toUtcDayIndex(safeNow);
  const lastSeenDay = toUtcDayIndex(state.lastSeenTimestampMs);

  // Guard against backwards device clock skew (e.g. rolling OS date back to replay rewards).
  if (state.lastClaimDayUtc !== null && (todayDay < state.lastClaimDayUtc || todayDay < lastSeenDay)) {
    return {
      canClaim: false,
      nextDayIndex: Math.max(1, Math.min(7, state.streakCount || 1)),
      rewardCredits: 0,
      streakCount: state.streakCount,
      reason: 'clock-skew',
    };
  }

  if (state.lastClaimDayUtc !== null && todayDay === state.lastClaimDayUtc) {
    const nextIdx = (state.streakCount % 7) + 1;
    return {
      canClaim: false,
      nextDayIndex: nextIdx,
      rewardCredits: DAILY_REWARD_SCHEDULE[nextIdx - 1] ?? 150,
      streakCount: state.streakCount,
      reason: 'already-claimed',
    };
  }

  const continuesStreak = state.lastClaimDayUtc !== null && todayDay === state.lastClaimDayUtc + 1;
  const nextStreak = continuesStreak ? ((state.streakCount % 7) + 1) : 1;
  const rewardCredits = DAILY_REWARD_SCHEDULE[nextStreak - 1] ?? 150;

  return {
    canClaim: true,
    nextDayIndex: nextStreak,
    rewardCredits,
    streakCount: state.streakCount,
    reason: null,
  };
}

export function claimDailyReward(
  state: DailyRewardState,
  nowMs: number,
):
  | { readonly ok: true; readonly nextState: DailyRewardState; readonly rewardCredits: number }
  | { readonly ok: false; readonly nextState: DailyRewardState; readonly rewardCredits: 0; readonly reason: DailyClaimRejectReason } {
  const status = getDailyRewardStatus(state, nowMs);
  if (!status.canClaim) {
    return {
      ok: false,
      nextState: { ...state },
      rewardCredits: 0,
      reason: status.reason ?? 'already-claimed',
    };
  }
  const safeNow = Math.max(
    state.lastSeenTimestampMs,
    Number.isFinite(nowMs) && nowMs >= 0 ? Math.floor(nowMs) : state.lastSeenTimestampMs,
  );
  const nextState: DailyRewardState = {
    lastClaimDayUtc: toUtcDayIndex(safeNow),
    streakCount: status.nextDayIndex,
    lastSeenTimestampMs: safeNow,
    totalClaims: state.totalClaims + 1,
  };
  return {
    ok: true,
    nextState,
    rewardCredits: status.rewardCredits,
  };
}
