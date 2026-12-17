import { lastBoundary, needsReset } from './reset-time.js';

describe('lastBoundary', () => {
  it.each([
    ['2026-12-17T18:59:59Z', '2026-12-16T19:00:00.000Z'], // 03:59 KST → yesterday 04:00
    ['2026-12-17T19:00:00Z', '2026-12-17T19:00:00.000Z'], // 04:00 KST exactly
    ['2026-12-17T15:30:00Z', '2026-12-16T19:00:00.000Z'], // 00:30 KST → yesterday 04:00
    ['2026-12-17T14:30:00Z', '2026-12-16T19:00:00.000Z'], // 23:30 KST → today 04:00
  ])('of %s is %s', (now, expected) => {
    expect(lastBoundary(new Date(now)).toISOString()).toBe(expected);
  });
});

describe('needsReset', () => {
  const at = (iso: string) => new Date(iso);

  it('is true when the demo was never reset', () => {
    expect(needsReset(null, at('2026-12-17T15:00:00Z'))).toBe(true);
  });

  it('is false ten minutes after a reset between midnight and 04:00', () => {
    expect(
      needsReset(at('2026-12-17T15:10:00Z'), at('2026-12-17T15:20:00Z')),
    ).toBe(false);
  });

  it('is true at 04:00 after a reset at 03:59', () => {
    expect(
      needsReset(at('2026-12-17T18:59:00Z'), at('2026-12-17T19:00:00Z')),
    ).toBe(true);
  });
});
