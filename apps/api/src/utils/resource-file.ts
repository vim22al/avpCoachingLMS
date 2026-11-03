import { extname } from 'node:path';
import type { ResourceKind, ResourceMimeType } from '@avp/shared';
import { AppError } from './app-error.js';
import { sniffImageType, type UploadedFile } from './image.js';

// Lesson resource uploads (docs/SECURITY.md §7): the type comes from the bytes (magic numbers),
// and the file name's extension and the browser's declared MIME type must both agree with it.

export interface AcceptedResource {
  mimeType: ResourceMimeType;
  /** Extension used for the storage key and the download name, without the dot. */
  extension: 'pdf' | 'png' | 'jpg' | 'webp';
  kind: Extract<ResourceKind, 'PDF' | 'IMAGE'>;
}

const TYPES: Record<ResourceMimeType, AcceptedResource & { extensions: readonly string[] }> = {
  'application/pdf': {
    mimeType: 'application/pdf',
    extension: 'pdf',
    kind: 'PDF',
    extensions: ['.pdf'],
  },
  'image/png': { mimeType: 'image/png', extension: 'png', kind: 'IMAGE', extensions: ['.png'] },
  'image/jpeg': {
    mimeType: 'image/jpeg',
    extension: 'jpg',
    kind: 'IMAGE',
    extensions: ['.jpg', '.jpeg'],
  },
  'image/webp': { mimeType: 'image/webp', extension: 'webp', kind: 'IMAGE', extensions: ['.webp'] },
};

// Other names browsers and tools use for the same formats.
const MIME_ALIASES: Partial<Record<string, ResourceMimeType>> = {
  'application/x-pdf': 'application/pdf',
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
};

const PDF_SIGNATURE = Buffer.from('%PDF-', 'latin1');

/** The resource type from the file's first bytes, or null. */
export function sniffResourceType(bytes: Buffer): ResourceMimeType | null {
  if (bytes.length >= PDF_SIGNATURE.length && bytes.subarray(0, 5).equals(PDF_SIGNATURE)) {
    return 'application/pdf';
  }
  return sniffImageType(bytes);
}

const unsupported = (message: string) => new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', message);

/**
 * Accepts a resource only when its bytes are PDF/PNG/JPEG/WebP AND its extension AND its
 * declared MIME type name that same type. Anything else → 415 UNSUPPORTED_MEDIA_TYPE.
 */
export function assertAcceptedResource(file: UploadedFile): AcceptedResource {
  const type = sniffResourceType(file.buffer);
  if (!type) throw unsupported('Upload a PDF, PNG, JPEG or WebP file.');
  const accepted = TYPES[type];
  if (!accepted.extensions.includes(extname(file.originalname).toLowerCase())) {
    throw unsupported('The file name does not match the file type.');
  }
  const mime = file.mimetype.toLowerCase();
  if ((MIME_ALIASES[mime] ?? mime) !== type) {
    throw unsupported('The declared file type does not match the file.');
  }
  return { mimeType: accepted.mimeType, extension: accepted.extension, kind: accepted.kind };
}
