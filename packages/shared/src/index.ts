// Single entry with no relative imports: consumers (Next/Turbopack, tsc nodenext) resolve
// relative specifiers differently, so keep this file self-contained until a split is needed.

/** Every API route lives under this prefix. */
export const API_PREFIX = '/v1';

export type DependencyStatus = 'up' | 'down';

/** What the web app shows about API readiness; 'unknown' when the API itself is unreachable. */
export type ApiReadiness = {
  ok: boolean;
  database: DependencyStatus | 'unknown';
  redis: DependencyStatus | 'unknown';
};
