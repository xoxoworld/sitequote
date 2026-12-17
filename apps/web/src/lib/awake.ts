import { API_PREFIX } from "@sitequote/shared";

const CHECK_TIMEOUT_MS = 2_500;

/**
 * Whether the API process is up. It only listens once it can serve, so this does not ask about
 * Redis or the database: an outage there must not look like a sleeping server. The host answers
 * for a sleeping service with an HTML page, so only our own JSON counts.
 */
export async function fetchApiAwake(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(`${baseUrl}${API_PREFIX}/health/live`, {
      cache: "no-store",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    const body = (await res.json()) as { status?: unknown };
    return res.ok && body.status === "ok";
  } catch {
    return false;
  }
}

/** `waking` only after a few seconds, so an awake server never flashes the notice. */
export type AwakeState = "checking" | "waking" | "awake" | "failed";

/** Checks at once and then again and again, until the server is awake, time is up or aborted. */
export function watchAwake({
  check,
  onState,
  signal,
  delayMs = 3_000,
  intervalMs = 3_000,
  giveUpMs = 90_000,
}: {
  check: () => Promise<boolean>;
  onState: (state: AwakeState) => void;
  signal: AbortSignal;
  delayMs?: number;
  intervalMs?: number;
  giveUpMs?: number;
}): Promise<void> {
  return new Promise((resolve) => {
    let over = false;
    let next: ReturnType<typeof setTimeout> | undefined;
    const finish = (state?: AwakeState) => {
      if (over) return;
      over = true;
      clearTimeout(next);
      clearTimeout(slow);
      clearTimeout(limit);
      if (state) onState(state);
      resolve();
    };
    const slow = setTimeout(() => onState("waking"), delayMs);
    const limit = setTimeout(() => finish("failed"), giveUpMs);
    const ask = async () => {
      const awake = await check().catch(() => false);
      if (over) return;
      if (awake) finish("awake");
      else next = setTimeout(ask, intervalMs);
    };
    signal.addEventListener("abort", () => finish());
    onState("checking");
    void ask();
  });
}
