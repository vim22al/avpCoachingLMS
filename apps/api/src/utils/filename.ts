// Uploaded file names are untrusted. They are kept only as display metadata (docs/SECURITY.md
// §7) and never reach a storage key or file path; these helpers make them safe to show and to
// put in a download's Content-Disposition header.

/** Longest display name kept, in characters, not counting the extension. */
export const MAX_FILENAME_STEM_LENGTH = 100;

// Control and format characters (incl. bidi overrides such as U+202E, which can make
// "evil‮fdp.exe" look like "evilexe.pdf"), plus characters Windows/macOS refuse in names.
const UNSAFE_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}"*:<>?|\\/]/gu;

/**
 * A safe display name for an upload: the last path segment of `original`, without control,
 * bidi or reserved characters, its own extension replaced by `extension` (the one matching the
 * file's real type), at most MAX_FILENAME_STEM_LENGTH characters before it. Never empty.
 */
export function sanitizeDisplayFilename(original: string, extension: string): string {
  const base = original.normalize('NFC').split(/[/\\]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base)
    .replace(UNSAFE_CHARACTERS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Leading dots would make hidden files; trailing dots/spaces are dropped by Windows.
    .replace(/^[.\s]+|[.\s]+$/g, '');
  // Cut by code points so a surrogate pair is never split.
  const short = Array.from(stem).slice(0, MAX_FILENAME_STEM_LENGTH).join('').trim();
  return `${short || 'file'}.${extension.replace(/^\./, '').toLowerCase()}`;
}

/** Display title derived from a sanitized file name (the name without its extension). */
export function titleFromFilename(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? filename.slice(0, dot) : filename;
}

/** RFC 8187 / 5987 encoding for `filename*` (percent-encodes everything but attr-chars). */
function encodeRfc8187(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * `Content-Disposition: attachment` with an ASCII fallback `filename` (non-ASCII and quoting
 * characters replaced) and the exact UTF-8 name in `filename*`, which every current browser
 * prefers. No user-supplied character can end the header value or start a new parameter.
 */
export function attachmentDisposition(filename: string): string {
  const ascii = filename
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\%;]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc8187(filename)}`;
}
