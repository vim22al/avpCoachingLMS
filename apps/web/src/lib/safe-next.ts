// A dummy origin used only to parse relative paths; anything resolving elsewhere is rejected.
const PARSE_ORIGIN = 'https://app.invalid';

/**
 * Returns `value` when it is a safe in-app path to redirect to after login, otherwise null.
 * Only same-origin absolute paths are accepted: "/dashboard?x=1#y" passes, while
 * "https://evil.com", "//evil.com", "/\\evil.com" and "javascript:…" are rejected, so a crafted
 * `?next=` can never become an open redirect.
 */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || value.length > 2048) return null;
  // Must be root-relative, never protocol-relative; browsers treat "\" like "/" in URLs.
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  // Control characters (tabs and newlines are stripped by URL parsers) can hide a scheme or host.
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return null;
  }

  let url: URL;
  try {
    url = new URL(value, PARSE_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== PARSE_ORIGIN) return null;
  // Dot segments are resolved during parsing, so "/.//evil.com" or "/a/..//evil.com" only
  // become protocol-relative now: check the normalised path, which is what is returned.
  if (url.pathname.startsWith('//') || url.pathname.startsWith('/\\')) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The login URL that brings the user back to `path` afterwards. */
export function loginPathFor(path: string): string {
  const next = safeNextPath(path);
  return next && next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login';
}
