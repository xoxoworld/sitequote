const HOME = "/requests";
const BASE = "http://sitequote.invalid";

/**
 * Where to go after sign-in: only a path on this site. The value is parsed the way the browser
 * will parse it (which drops tabs and newlines, so "/\t/evil.example" means "//evil.example"),
 * and anything that resolves to another origin goes home.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return HOME;
  let url: URL;
  try {
    url = new URL(next, BASE);
  } catch {
    return HOME;
  }
  if (url.origin !== BASE) return HOME;
  return url.pathname + url.search + url.hash;
}
