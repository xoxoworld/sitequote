const SEOUL = 'Asia/Seoul';

/** Q-2027-0012: at least four digits, more when a year runs past 9999. */
export function formatQuoteNumber(year: number, seq: number): string {
  return `Q-${year}-${String(seq).padStart(4, '0')}`;
}

/** Today's date in Seoul as YYYY-MM-DD. */
export function seoulDate(now: Date): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: SEOUL }).format(now);
}

/** Quote numbers follow the Seoul calendar year. */
export function quoteYear(now: Date): number {
  return Number(seoulDate(now).slice(0, 4));
}

/** YYYY-MM-DD plus days, as YYYY-MM-DD. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** True when YYYY-MM-DD names a real day (2027-02-30 does not). */
export function isCalendarDate(date: string): boolean {
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}
