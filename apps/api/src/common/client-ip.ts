import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { normalizeIp } from '@nestjs/throttler';

/** Sent by the web app on every API call it makes for a person in a browser. */
export const PROXY_SECRET_HEADER = 'x-sitequote-proxy';
export const CLIENT_IP_HEADER = 'x-sitequote-client-ip';

/** What the throttler hands over: an Express request, typed loosely. */
type Req = Record<string, any>;

function sameSecret(sent: string, secret: string): boolean {
  const a = Buffer.from(sent);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The address rate limits count against. Staff requests reach the API from the web server, so
 * that server forwards the browser's address; it is believed only with the shared secret
 * (WEB_PROXY_SECRET) and only when it is an IP address. Otherwise the connection's own address.
 */
export function clientIp(req: Req, secret: string | undefined): string {
  const fallback = normalizeIp(typeof req.ip === 'string' ? req.ip : '');
  if (!secret) return fallback;
  const headers = (req.headers ?? {}) as Record<string, unknown>;
  const sent = headers[PROXY_SECRET_HEADER];
  const forwarded = headers[CLIENT_IP_HEADER];
  if (typeof sent !== 'string' || typeof forwarded !== 'string')
    return fallback;
  if (!sameSecret(sent, secret) || isIP(forwarded) === 0) return fallback;
  return normalizeIp(forwarded);
}
