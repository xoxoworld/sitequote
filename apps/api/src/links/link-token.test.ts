import {
  deriveLinkToken,
  hashLinkToken,
  looksLikeLinkToken,
} from './link-token.js';

const SECRET = 's'.repeat(32);
const ID = '0b6f2b9e-6f5a-4b8e-9a51-6c1b8e7d2a10';

describe('link tokens', () => {
  it('same id and secret give the same 43-char token', () => {
    const token = deriveLinkToken(SECRET, ID);
    expect(token).toHaveLength(43);
    expect(deriveLinkToken(SECRET, ID)).toBe(token);
    expect(looksLikeLinkToken(token)).toBe(true);
  });

  it('another secret gives another token', () => {
    expect(deriveLinkToken('t'.repeat(32), ID)).not.toBe(
      deriveLinkToken(SECRET, ID),
    );
  });

  it('the hash is sha256 hex and differs from the token', () => {
    const token = deriveLinkToken(SECRET, ID);
    expect(hashLinkToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashLinkToken(token)).not.toContain(token);
  });

  it('looksLikeLinkToken rejects 42 chars and "+"', () => {
    expect(looksLikeLinkToken('a'.repeat(42))).toBe(false);
    expect(looksLikeLinkToken('a'.repeat(42) + '+')).toBe(false);
    expect(looksLikeLinkToken('a'.repeat(43))).toBe(true);
  });
});
