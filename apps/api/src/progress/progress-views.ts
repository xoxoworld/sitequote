import type {
  ProgressView,
  PublicProgressView,
  StepView,
} from '@sitequote/shared';
import type { PhotoState, StepStatus } from '../generated/prisma/enums.js';
import { isoDate, won } from '../quotes/quote-views.js';
import { overallPercent } from './step-rules.js';

/** How long the customer link stays open after every step is done. */
export const CLOSE_AFTER_DAYS = 90;
const DAY_MS = 86_400_000;

export type StepRow = {
  id: string;
  name: string;
  startDate: Date | null;
  endDate: Date | null;
  status: StepStatus;
  percent: number;
  contractAmount: bigint;
  memo: string | null;
  amountChangedAt?: Date | null;
  updatedAt: Date;
  photos?: { id: string; state: PhotoState; createdAt: Date }[];
};

export type VersionProgressRow = {
  versionNo: number;
  progressCompletedAt: Date | null;
  progressClosedAt: Date | null;
};

/** When the link closes for a completion time, or null while the job is not done. */
export function closesAt(completedAt: Date | null): Date | null {
  return completedAt
    ? new Date(completedAt.getTime() + CLOSE_AFTER_DAYS * DAY_MS)
    : null;
}

/** A step as staff see it, memo included. */
export function stepView(s: StepRow): StepView<Date> {
  return {
    id: s.id,
    name: s.name,
    startDate: s.startDate ? isoDate(s.startDate) : null,
    endDate: s.endDate ? isoDate(s.endDate) : null,
    status: s.status,
    percent: s.percent,
    contractAmount: won(s.contractAmount),
    memo: s.memo,
    amountChanged: !!s.amountChangedAt && s.percent > 0 && s.percent < 100,
    photos: (s.photos ?? []).map((p) => ({
      id: p.id,
      state: p.state,
      createdAt: p.createdAt,
    })),
    updatedAt: s.updatedAt,
  };
}

export function progressView(
  v: VersionProgressRow,
  steps: StepRow[],
): ProgressView<Date> {
  return {
    versionNo: v.versionNo,
    overall: overallPercent(steps.map((s) => s.percent)),
    completedAt: v.progressCompletedAt,
    closesAt: closesAt(v.progressCompletedAt),
    closedAt: v.progressClosedAt,
    steps: steps.map(stepView),
  };
}

/**
 * The customer's view, built field by field so nothing staff-only (the memo) can slip in.
 * Only photos whose sizes are ready are listed.
 */
export function publicProgressView(
  v: Pick<VersionProgressRow, 'progressCompletedAt'>,
  steps: StepRow[],
): PublicProgressView<Date> {
  return {
    overall: overallPercent(steps.map((s) => s.percent)),
    completedAt: v.progressCompletedAt,
    closesAt: closesAt(v.progressCompletedAt),
    steps: steps.map((s) => ({
      id: s.id,
      name: s.name,
      startDate: s.startDate ? isoDate(s.startDate) : null,
      endDate: s.endDate ? isoDate(s.endDate) : null,
      status: s.status,
      percent: s.percent,
      photos: (s.photos ?? [])
        .filter((p) => p.state === 'ready')
        .map((p) => ({ id: p.id })),
    })),
  };
}
