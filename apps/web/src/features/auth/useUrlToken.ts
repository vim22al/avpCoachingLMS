import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

/** `token` from a `#token=…` fragment (emailed links) or, for older links, `?token=…`. */
function tokenFrom(search: string, hash: string): string | null {
  return (
    new URLSearchParams(hash.replace(/^#/, '')).get('token') ??
    new URLSearchParams(search).get('token')
  );
}

/**
 * Reads a one-time token from an emailed link, then removes it from the address bar (and so
 * from history) and stops the page sending a Referer while it is open, so the token can't leak
 * through history, shoulder-surfing, screenshots or third-party requests. Links carry it in the
 * fragment (`#token=…`), which browsers never send to the server, so it stays out of access logs.
 */
export function useUrlToken(): string | null {
  const location = useLocation();
  const navigate = useNavigate();
  // Read once: the token stays in state after it has been stripped from the URL.
  const [token] = useState(() => tokenFrom(location.search, location.hash));

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.append(meta);
    return () => meta.remove();
  }, []);

  const hasTokenInUrl = tokenFrom(location.search, location.hash) !== null;
  useEffect(() => {
    if (!hasTokenInUrl) return;
    const params = new URLSearchParams(location.search);
    params.delete('token');
    const search = params.toString();
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
    hashParams.delete('token');
    const hash = hashParams.toString();
    // A router "replace" navigation uses history.replaceState, so the token-bearing entry is gone.
    void navigate(
      {
        pathname: location.pathname,
        search: search ? `?${search}` : '',
        hash: hash ? `#${hash}` : '',
      },
      { replace: true, preventScrollReset: true },
    );
  }, [hasTokenInUrl, location.pathname, location.search, location.hash, navigate]);

  return token;
}
