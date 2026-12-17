/** How long a rotation's result is handed to latecomers. */
export const HOLD_MS = 30_000;

export type TokenPair = { accessToken: string; refreshToken: string };
type Held = { result: Promise<TokenPair>; settledAt: number | null };

/**
 * One browser's requests can reach different web servers (Vercel runs several), each presenting
 * the same refresh token: a second use would count as theft and end the session. The web servers
 * therefore share one rotation here, and latecomers get its pair for HOLD_MS. Failures are not
 * held. Kept in this process: with more than one API instance, this needs a shared store.
 */
export class SharedRefresh {
  private readonly held = new Map<string, Held>();

  constructor(private readonly now: () => number = Date.now) {}

  refresh(token: string, run: () => Promise<TokenPair>): Promise<TokenPair> {
    const t = this.now();
    for (const [key, { settledAt }] of this.held)
      if (settledAt !== null && t - settledAt > HOLD_MS) this.held.delete(key);

    const existing = this.held.get(token);
    if (existing) return existing.result;

    const entry: Held = { result: run(), settledAt: null };
    this.held.set(token, entry);
    entry.result.then(
      () => (entry.settledAt = this.now()),
      () => this.held.delete(token),
    );
    return entry.result;
  }
}
