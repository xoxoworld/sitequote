const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 04:00 in Seoul is 19:00 UTC, five hours before a UTC midnight. Korea has no summer time. */
const BEFORE_UTC_MIDNIGHT = 5 * HOUR;

/** The most recent 04:00 in Seoul at or before `now`. */
export function lastBoundary(now: Date): Date {
  const shifted = now.getTime() + BEFORE_UTC_MIDNIGHT;
  return new Date(Math.floor(shifted / DAY) * DAY - BEFORE_UTC_MIDNIGHT);
}

/**
 * Compares with the last 04:00 that has passed, not "today's 04:00": between midnight and 04:00
 * that one is still ahead, and every check would reset again.
 */
export function needsReset(resetAt: Date | null, now: Date): boolean {
  return resetAt === null || resetAt < lastBoundary(now);
}
