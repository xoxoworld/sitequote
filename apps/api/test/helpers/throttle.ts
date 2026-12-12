import type { INestApplication } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';

/**
 * Clears the rate-limit counters, so one test file can sign up more often than the
 * production limit allows. The in-memory store's shutdown hook clears every counter and
 * its sweep restarts on the next hit.
 */
export function resetThrottle(app: INestApplication): void {
  app
    .get<{ onApplicationShutdown(): void }>(ThrottlerStorage)
    .onApplicationShutdown();
}
