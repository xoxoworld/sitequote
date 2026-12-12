import { normalizeEmail } from './normalize-email.js';

describe('normalizeEmail', () => {
  it('trims, lowercases and NFC-normalizes', () => {
    // "e" + combining acute (NFD) becomes the single NFC "é".
    expect(normalizeEmail('  Kim.É@Example.COM ')).toBe('kim.é@example.com');
  });
});
