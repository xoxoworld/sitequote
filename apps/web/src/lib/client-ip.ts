/**
 * The browser's address as this server received it: the last X-Forwarded-For entry, which is
 * what the nearest hop added (Next itself fills the header from the socket when nothing is in
 * front of it). With more than one proxy in front of the web app this needs a hop count.
 */
export function clientIpFrom(headers: Headers): string | null {
  const entries = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return entries.at(-1) ?? null;
}

/**
 * Headers that let the API rate-limit the person rather than this server (the API checks the
 * secret and that the value is an IP address). Nothing when WEB_PROXY_SECRET is not set.
 */
export function forwardingHeaders(
  ip: string | null,
  env: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const secret = env.WEB_PROXY_SECRET;
  if (!secret || !ip) return {};
  return { "x-sitequote-proxy": secret, "x-sitequote-client-ip": ip };
}
