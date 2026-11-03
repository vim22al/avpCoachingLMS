import { RESOURCE_ACCEPTED_TYPES, RESOURCE_DEFAULT_MAX_BYTES } from '@avp/shared';

/** For the file picker's `accept` attribute. */
export const RESOURCE_ACCEPT = RESOURCE_ACCEPTED_TYPES.join(',');

const EXTENSIONS = /\.(pdf|png|jpe?g|webp)$/i;

/**
 * A quick check before uploading a lesson file. The server is the real check (it reads the
 * bytes, and its RESOURCE_MAX_MB setting may differ from the default limit used here).
 * Returns an error message, or null when the file may be uploaded.
 */
export function checkResourceFile(file: Pick<File, 'name' | 'size' | 'type'>): string | null {
  const typeOk = (RESOURCE_ACCEPTED_TYPES as readonly string[]).includes(file.type);
  if (!typeOk || !EXTENSIONS.test(file.name)) {
    return 'Choose a PDF, PNG, JPEG or WebP file.';
  }
  if (file.size === 0) return 'This file is empty.';
  if (file.size > RESOURCE_DEFAULT_MAX_BYTES) {
    return `The file must be ${RESOURCE_DEFAULT_MAX_BYTES / (1024 * 1024)} MB or smaller.`;
  }
  return null;
}
