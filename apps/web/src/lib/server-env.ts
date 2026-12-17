/**
 * The API's base URL, read on the server at request time (never at build time or in the
 * browser). Deployments must set it; there is no fallback.
 */
export function apiUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const url = env.API_URL?.trim();
  if (!url) throw new Error("API_URL is not set");
  return url.replace(/\/+$/, "");
}

/**
 * The API's address as browsers reach it (the notification socket). Defaults to API_URL;
 * set API_PUBLIC_URL when the web server reaches the API by a private address.
 */
export function apiPublicUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const url = env.API_PUBLIC_URL?.trim();
  return url ? url.replace(/\/+$/, "") : apiUrl(env);
}

/** Whether the sign-in page offers the demo accounts. Off unless DEMO_ENABLED is "true". */
export function demoEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.DEMO_ENABLED?.trim() === "true";
}
