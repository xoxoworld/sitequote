import {
  generateIntegrationKey,
  hashIntegrationKey,
} from './integration-key.js';

describe('integration keys', () => {
  it('carry a prefix and a hash of the full key', () => {
    const made = generateIntegrationKey();
    expect(made.key).toMatch(/^sq_[A-Za-z0-9_-]{43}$/);
    expect(made.prefix).toBe(made.key.slice(0, 8));
    expect(made.hash).toBe(hashIntegrationKey(made.key));
    expect(made.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('are different every time', () => {
    expect(generateIntegrationKey().key).not.toBe(generateIntegrationKey().key);
  });
});
