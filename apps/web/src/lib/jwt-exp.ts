/** The `exp` claim (seconds) of a JWT, read without verifying it; null if unreadable. */
export function decodeExp(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const exp = (
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
        exp?: unknown;
      }
    ).exp;
    return typeof exp === "number" ? exp : null;
  } catch {
    return null;
  }
}
