/**
 * The API's base URL, read on the server at request time (never at build time or in the
 * browser). Deployments must set it; there is no fallback.
 */
export function apiUrl(env: Record<string, string | undefined> = process.env): string {
  const url = env.API_URL;
  if (!url) throw new Error("API_URL is not set");
  return url.replace(/\/+$/, "");
}
