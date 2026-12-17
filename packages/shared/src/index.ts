/** Every API route lives under this prefix. */
export const API_PREFIX = "/v1";

export type DependencyStatus = "up" | "down";

/** What the web app shows about API readiness; 'unknown' when the API itself is unreachable. */
export type ApiReadiness = {
  ok: boolean;
  database: DependencyStatus | "unknown";
  redis: DependencyStatus | "unknown";
};

export * from "./vocabulary.js";
export * from "./money.js";
export * from "./demo.js";
export type * from "./api-types.js";
