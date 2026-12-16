import type { StepStatus } from '../generated/prisma/enums.js';

export type StepProgress = { status: StepStatus; percent: number };

/**
 * A step's status and percent after a change: done is always 100 and pending always 0, so a
 * percent may be given only when the step ends up in progress.
 */
export function applyStepPatch(
  current: StepProgress,
  patch: { status?: StepStatus; percent?: number },
): StepProgress | 'percent_not_in_progress' {
  const status = patch.status ?? current.status;
  if (patch.percent !== undefined) {
    if (status !== 'in_progress') return 'percent_not_in_progress';
    return { status, percent: patch.percent };
  }
  if (status === 'done') return { status, percent: 100 };
  if (status === 'pending') return { status, percent: 0 };
  return { status, percent: current.percent };
}

/** The whole job's progress: the rounded mean of the steps, 0 when there are none. */
export function overallPercent(percents: number[]): number {
  if (percents.length === 0) return 0;
  return Math.round(percents.reduce((a, b) => a + b, 0) / percents.length);
}
