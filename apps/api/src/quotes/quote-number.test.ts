import { formatQuoteNumber, quoteYear, seoulDate } from './quote-number.js';

describe('quote numbers', () => {
  it('formats Q-2027-0012', () => {
    expect(formatQuoteNumber(2027, 12)).toBe('Q-2027-0012');
    expect(formatQuoteNumber(2027, 12345)).toBe('Q-2027-12345');
  });

  it('uses the Seoul year at 2026-12-31T15:00Z', () => {
    expect(quoteYear(new Date('2026-12-31T14:59:59Z'))).toBe(2026);
    expect(quoteYear(new Date('2026-12-31T15:00:00Z'))).toBe(2027);
  });

  it("gives today's date in Seoul", () => {
    expect(seoulDate(new Date('2026-12-31T15:00:00Z'))).toBe('2027-01-01');
  });
});
