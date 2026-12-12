/**
 * ioredis emits `error` on every reconnect attempt while Redis is down (about one every 2s).
 * This logs the first error of each outage and stays quiet until the client is ready again.
 */
export function createOutageLogger(warn: (msg: string) => void): {
  onError(err: Error): void;
  onReady(): void;
} {
  let down = false;
  return {
    onError(err) {
      if (down) return;
      down = true;
      warn(`redis unavailable: ${err.message}`);
    },
    onReady() {
      down = false;
    },
  };
}
