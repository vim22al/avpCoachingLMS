import { THUMBNAIL_ACCEPTED_TYPES, THUMBNAIL_MAX_BYTES } from '@avp/shared';

/** For the file picker's `accept` attribute. */
export const THUMBNAIL_ACCEPT = THUMBNAIL_ACCEPTED_TYPES.join(',');

const EXTENSIONS = /\.(png|jpe?g|webp)$/i;

/**
 * A quick check before uploading, so an admin isn't kept waiting for a file the server will
 * reject anyway. The server is the real check: it reads the file's bytes, not its name.
 * Returns an error message, or null when the file may be uploaded.
 */
export function checkThumbnailFile(file: Pick<File, 'name' | 'size' | 'type'>): string | null {
  const typeOk = (THUMBNAIL_ACCEPTED_TYPES as readonly string[]).includes(file.type);
  if (!typeOk || !EXTENSIONS.test(file.name)) {
    return 'Choose a PNG, JPEG or WebP image.';
  }
  if (file.size === 0) return 'This file is empty.';
  if (file.size > THUMBNAIL_MAX_BYTES) {
    return `The image must be ${THUMBNAIL_MAX_BYTES / (1024 * 1024)} MB or smaller.`;
  }
  return null;
}
