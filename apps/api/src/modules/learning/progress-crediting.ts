import {
  DEFAULT_COMPLETION_THRESHOLD_PERCENT,
  PROGRESS_MAX_CREDIT_PER_REPORT_SECONDS,
  PROGRESS_MAX_PLAYBACK_RATE,
  PROGRESS_MIN_INTERVAL_SECONDS,
} from '@avp/shared';

// Server-side watch-time crediting (docs/PRD.md §4.8). Pure, so it is unit-tested directly.
//
// The client only reports where the player is; the server decides how much of that counts:
//
//   advance  = max(0, reportedPosition − previousPosition)          (seconds moved forward)
//   wall     = (now − previousReportAt) × MAX_PLAYBACK_RATE         (most that could be watched)
//   credited = floor(min(advance, wall, MAX_CREDIT_PER_REPORT))
//   watched  = min(watched + credited, duration)
//   completed once watched ≥ threshold% × duration (and never "un-completed")
//
// - The first report of a lesson only sets the baseline (credits nothing): the player sends
//   one when playback starts.
// - Seeking forward moves the position (and resume point) but credits at most the wall-clock
//   allowance; seeking back credits nothing until playback passes the old position again.
//   Re-watching a part counts again, but `watched` never exceeds the duration.
// - Reports less than MIN_INTERVAL after the previous one are ignored (not written).
// - `playing` does not change the formula: a pause report still credits the time played up to
//   the pause, and time spent paused never advances the position, so it earns nothing.
// This deters casual skipping; it is not cheat-proof (docs/SECURITY.md §15).

export interface CreditRules {
  minIntervalMs: number;
  maxPlaybackRate: number;
  maxCreditPerReportSeconds: number;
  completionThresholdPercent: number;
}

export const DEFAULT_CREDIT_RULES: CreditRules = {
  minIntervalMs: PROGRESS_MIN_INTERVAL_SECONDS * 1000,
  maxPlaybackRate: PROGRESS_MAX_PLAYBACK_RATE,
  maxCreditPerReportSeconds: PROGRESS_MAX_CREDIT_PER_REPORT_SECONDS,
  completionThresholdPercent: DEFAULT_COMPLETION_THRESHOLD_PERCENT,
};

export interface ProgressState {
  positionSeconds: number;
  furthestSeconds: number;
  watchedSeconds: number;
  lastHeartbeatAt: Date | null;
  completed: boolean;
}

export interface ProgressReport {
  positionSeconds: number;
  playing: boolean;
}

export type CreditOutcome =
  | { recorded: false }
  | {
      recorded: true;
      next: Omit<ProgressState, 'lastHeartbeatAt'> & { lastHeartbeatAt: Date };
      creditedSeconds: number;
      /** True only on the report that crossed the completion threshold. */
      justCompleted: boolean;
    };

/** True when watched time reaches the threshold share of a known, positive duration. */
export function meetsCompletionThreshold(
  watchedSeconds: number,
  durationSeconds: number | null,
  thresholdPercent: number,
): boolean {
  if (durationSeconds === null || durationSeconds <= 0) return false;
  return watchedSeconds * 100 >= thresholdPercent * durationSeconds;
}

/**
 * Applies one progress report. `durationSeconds` is the lesson video's length (null when
 * unknown: nothing is clamped to it and the lesson cannot complete from watching).
 */
export function creditProgress(
  state: ProgressState,
  report: ProgressReport,
  durationSeconds: number | null,
  now: Date,
  rules: CreditRules = DEFAULT_CREDIT_RULES,
): CreditOutcome {
  const sinceLastMs =
    state.lastHeartbeatAt === null ? null : now.getTime() - state.lastHeartbeatAt.getTime();
  // Also covers a clock that went backwards (negative interval).
  if (sinceLastMs !== null && sinceLastMs < rules.minIntervalMs) return { recorded: false };

  const cap = durationSeconds !== null && durationSeconds > 0 ? durationSeconds : null;
  const reported = Math.max(0, Math.floor(report.positionSeconds));
  const position = cap === null ? reported : Math.min(reported, cap);

  const advance = Math.max(0, position - state.positionSeconds);
  const wallAllowance = sinceLastMs === null ? 0 : (sinceLastMs / 1000) * rules.maxPlaybackRate;
  const creditedSeconds = Math.floor(
    Math.min(advance, wallAllowance, rules.maxCreditPerReportSeconds),
  );
  const uncapped = state.watchedSeconds + creditedSeconds;
  const watchedSeconds = cap === null ? uncapped : Math.min(uncapped, cap);

  const reachesThreshold = meetsCompletionThreshold(
    watchedSeconds,
    cap,
    rules.completionThresholdPercent,
  );
  return {
    recorded: true,
    creditedSeconds: watchedSeconds - state.watchedSeconds,
    justCompleted: !state.completed && reachesThreshold,
    next: {
      positionSeconds: position,
      furthestSeconds: Math.max(state.furthestSeconds, position),
      watchedSeconds,
      lastHeartbeatAt: now,
      completed: state.completed || reachesThreshold,
    },
  };
}

/** Whole percent of `completed` out of `total`, rounded down (100 only when all are done). */
export function progressPercent(completed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.floor((completed * 100) / total));
}

/** Watched share of a lesson for display (null when the duration is unknown). */
export function watchedPercent(
  watchedSeconds: number,
  durationSeconds: number | null,
): number | null {
  if (durationSeconds === null || durationSeconds <= 0) return null;
  return Math.min(100, Math.floor((watchedSeconds * 100) / durationSeconds));
}
