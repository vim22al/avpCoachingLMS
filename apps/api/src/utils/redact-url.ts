// Query keys whose values are never logged (one-time links, OAuth-style codes, signatures).
const SENSITIVE_QUERY_KEY = /token|secret|password|code|signature|key/i;

function decodeKey(raw: string): string {
  try {
    return decodeURIComponent(raw.replaceAll('+', ' '));
  } catch {
    return raw;
  }
}

/**
 * The URL as it may appear in logs: the path, and the query string with the values of
 * sensitive keys replaced by `[REDACTED]` (docs/SECURITY.md §13 — tokens are never logged).
 * Emailed links carry their token in the fragment, which never reaches the server; this guards
 * against old `?token=` links and any future query-string secret.
 */
export function redactUrl(url: string): string {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url;
  const query = url
    .slice(queryStart + 1)
    .split('&')
    .map((pair) => {
      const separator = pair.indexOf('=');
      const rawKey = separator === -1 ? pair : pair.slice(0, separator);
      return SENSITIVE_QUERY_KEY.test(decodeKey(rawKey)) ? `${rawKey}=[REDACTED]` : pair;
    })
    .join('&');
  return `${url.slice(0, queryStart)}?${query}`;
}
