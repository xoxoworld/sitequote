import { resolve } from 'node:path';
import { config } from 'dotenv';

/** Loads the repo-root .env without overriding values already set (CI sets them directly). */
export function loadRootEnv(): void {
  config({
    path: resolve(import.meta.dirname, '../../../../.env'),
    quiet: true,
  });
}
