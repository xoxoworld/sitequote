const HOME = "/requests";

/** Where to go after sign-in: only a path on this site ("/x"), never "//host" or "/\host". */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return HOME;
  return next;
}
