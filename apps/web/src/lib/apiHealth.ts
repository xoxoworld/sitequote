import {
  API_PREFIX,
  type ApiReadiness,
  type DependencyStatus,
} from "@sitequote/shared";

const UNREACHABLE: ApiReadiness = {
  ok: false,
  database: "unknown",
  redis: "unknown",
};

function readStatus(
  details: unknown,
  key: "database" | "redis",
): DependencyStatus | "unknown" {
  const status = (
    details as Record<string, { status?: unknown }> | undefined
  )?.[key]?.status;
  return status === "up" || status === "down" ? status : "unknown";
}

/**
 * Asks the API whether Postgres and Redis are ready. 200 and 503 both carry per-dependency
 * details; a network error, a 2s timeout or a non-JSON body means the API itself is unreachable.
 */
export async function fetchApiReadiness(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiReadiness> {
  try {
    const res = await fetchImpl(`${baseUrl}${API_PREFIX}/health/ready`, {
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
    });
    const body = (await res.json()) as { details?: unknown };
    return {
      ok: res.ok,
      database: readStatus(body.details, "database"),
      redis: readStatus(body.details, "redis"),
    };
  } catch {
    return UNREACHABLE;
  }
}
