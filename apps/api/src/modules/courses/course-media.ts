import { randomUUID } from 'node:crypto';
import { THUMBNAIL_DEFAULT_WIDTH, THUMBNAIL_WIDTHS } from '@avp/shared';
import type { StorageProvider } from '../../providers/storage/index.js';

// A course stores the base key `thumbnails/{courseId}/{uuid}`; each width is a separate WebP
// object `{base}-{width}.webp`. A new upload always gets a new uuid, so URLs never change
// content and can be cached forever.

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// Site images (hero, testimonial avatars, OG image; POST /admin/media) use the base key
// `site/{uuid}` and the same WebP variants.
const PUBLIC_MEDIA_KEY = new RegExp(
  `^(?:thumbnails/${UUID}|site)/${UUID}-(?:${THUMBNAIL_WIDTHS.join('|')})\\.webp$`,
);

export function newSiteMediaBaseKey(): string {
  return `site/${randomUUID()}`;
}

export function newThumbnailBaseKey(courseId: string): string {
  return `thumbnails/${courseId.toLowerCase()}/${randomUUID()}`;
}

export function thumbnailVariantKey(baseKey: string, width: number): string {
  return `${baseKey}-${width}.webp`;
}

export function thumbnailVariantKeys(baseKey: string): string[] {
  return THUMBNAIL_WIDTHS.map((width) => thumbnailVariantKey(baseKey, width));
}

/** True only for generated thumbnail and site image keys (what the public media route serves). */
export function isPublicMediaKey(key: string): boolean {
  return PUBLIC_MEDIA_KEY.test(key);
}

export interface ThumbnailFields {
  thumbnailUrl: string | null;
  thumbnailSrcSet: string | null;
}

/** `thumbnailUrl` (640px) and a ready-made `srcset` for a course's stored thumbnail key. */
export function thumbnailFields(storage: StorageProvider, baseKey: string | null): ThumbnailFields {
  if (!baseKey) return { thumbnailUrl: null, thumbnailSrcSet: null };
  return {
    thumbnailUrl: storage.publicUrl(thumbnailVariantKey(baseKey, THUMBNAIL_DEFAULT_WIDTH)),
    thumbnailSrcSet: THUMBNAIL_WIDTHS.map(
      (width) => `${storage.publicUrl(thumbnailVariantKey(baseKey, width))} ${width}w`,
    ).join(', '),
  };
}
