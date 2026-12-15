/** A customer link token as the API issues it (43 base64url characters). Anything else never reaches an API path. */
export function isLinkToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}
