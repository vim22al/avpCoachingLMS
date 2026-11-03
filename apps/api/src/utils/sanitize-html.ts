import sanitizeHtml from 'sanitize-html';
import { API_BASE_PATH } from '@avp/shared';

// Images may only come from this site's own media route (docs/SECURITY.md §6).
const OWN_MEDIA_PREFIX = `${API_BASE_PATH}/media/`;
const MEDIA_KEY_PATTERN = /^[a-z0-9][a-z0-9/._-]*$/;

function isOwnMediaSrc(src: string | undefined): boolean {
  if (!src?.startsWith(OWN_MEDIA_PREFIX)) return false;
  const key = src.slice(OWN_MEDIA_PREFIX.length);
  return MEDIA_KEY_PATTERN.test(key) && !key.split('/').includes('..');
}

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p',
    'h2',
    'h3',
    'h4',
    'strong',
    'em',
    'u',
    'a',
    'ul',
    'ol',
    'li',
    'blockquote',
    'code',
    'pre',
    'br',
    'hr',
    'img',
  ],
  allowedAttributes: { a: ['href', 'rel', 'target'], img: ['src', 'alt'] },
  // Absolute links: https and mailto only (no http, javascript:, data:, protocol-relative).
  allowedSchemes: ['https', 'mailto'],
  allowedSchemesByTag: { img: [] },
  allowProtocolRelative: false,
  // Removed tags lose their markup; script/style/textarea lose their text too (library default).
  disallowedTagsMode: 'discard',
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: {
        ...(attribs.href ? { href: attribs.href } : {}),
        ...(attribs.target === '_blank' ? { target: '_blank' } : {}),
        rel: 'noopener noreferrer nofollow',
      },
    }),
  },
  exclusiveFilter: (frame) => frame.tag === 'img' && !isOwnMediaSrc(frame.attribs.src),
};

/**
 * Sanitizes admin-authored rich text against the allow-list in docs/SECURITY.md §6. Applied on
 * every write of rich text (course and lesson descriptions now, CMS pages in Phase 9); the web
 * app renders the result only through its SafeHtml component.
 */
export function sanitizeRichText(html: string): string {
  return sanitizeHtml(html, OPTIONS).trim();
}
