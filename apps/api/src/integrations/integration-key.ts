import { createHash, randomBytes } from 'node:crypto';

/**
 * A partner site's key. 32 random bytes are too many to guess, so a plain SHA-256 is enough to
 * store it; the key itself is shown once and kept nowhere.
 */
export function generateIntegrationKey(): {
  key: string;
  prefix: string;
  hash: string;
} {
  const key = `sq_${randomBytes(32).toString('base64url')}`;
  return { key, prefix: key.slice(0, 8), hash: hashIntegrationKey(key) };
}

export function hashIntegrationKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}
