import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { loadRootEnv } from './load-env.js';

/** Brings sitequote_test up to the latest migration once, before any integration file runs. */
export default function setup(): void {
  loadRootEnv();
  const url = process.env.DATABASE_URL_TEST;
  if (!url)
    throw new Error('DATABASE_URL_TEST is required for integration tests');
  execSync('npx prisma migrate deploy', {
    cwd: resolve(import.meta.dirname, '../..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
