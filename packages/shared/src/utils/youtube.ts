// YouTube video ids (docs/ARCHITECTURE.md §5.2). Only the 11-character id is ever stored;
// URLs are parsed with `URL` and accepted only from the hosts below.

// `URL` exists in browsers and Node; this package builds without DOM or Node types, so the part
// used here is declared.
declare const URL: new (input: string) => {
  protocol: string;
  username: string;
  password: string;
  port: string;
  hostname: string;
  pathname: string;
  searchParams: { get(name: string): string | null };
};

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

const WATCH_HOSTS: ReadonlySet<string> = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
]);
const EMBED_HOSTS: ReadonlySet<string> = new Set([
  ...WATCH_HOSTS,
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);
const SHORT_HOSTS: ReadonlySet<string> = new Set(['youtu.be', 'www.youtu.be']);

/** Path prefixes on youtube.com whose next segment is the id. */
const ID_PATH_PREFIXES = ['embed', 'shorts', 'live', 'v'];

export function isYoutubeVideoId(value: string): boolean {
  return YOUTUBE_ID.test(value);
}

/**
 * The 11-character id from a bare id or a youtube.com / youtu.be / youtube-nocookie.com URL;
 * null for anything else (other hosts, other schemes, malformed ids, playlists without `v`).
 */
export function parseYoutubeVideoId(input: string): string | null {
  const value = input.trim();
  if (isYoutubeVideoId(value)) return value;
  if (value.length > 500) return null;

  let url: InstanceType<typeof URL>;
  try {
    // Pasted links often lack the scheme ("youtu.be/…").
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);

  let candidate: string | null | undefined;
  if (SHORT_HOSTS.has(host)) {
    candidate = segments.length === 1 ? segments[0] : null;
  } else if (WATCH_HOSTS.has(host) && segments.length === 1 && segments[0] === 'watch') {
    candidate = url.searchParams.get('v');
  } else if (
    EMBED_HOSTS.has(host) &&
    segments.length === 2 &&
    ID_PATH_PREFIXES.includes(segments[0] ?? '')
  ) {
    candidate = segments[1];
  }
  return candidate && isYoutubeVideoId(candidate) ? candidate : null;
}
