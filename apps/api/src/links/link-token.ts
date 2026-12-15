import { createHash, createHmac } from 'node:crypto';

/**
 * A customer link's token is derived from its id with a server secret, so the database keeps
 * only the hash and the email worker can rebuild the token from the link id alone.
 */
export function deriveLinkToken(secret: string, linkId: string): string {
  return createHmac('sha256', secret).update(linkId).digest('base64url');
}

/** What the database stores and looks tokens up by. */
export function hashLinkToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** 32 bytes of base64url: anything else is not worth a database lookup. */
export function looksLikeLinkToken(s: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(s);
}
