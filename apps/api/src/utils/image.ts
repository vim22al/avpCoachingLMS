import { extname } from 'node:path';
import sharp from 'sharp';
import type { THUMBNAIL_ACCEPTED_TYPES } from '@avp/shared';
import { AppError } from './app-error.js';

export type AcceptedImageType = (typeof THUMBNAIL_ACCEPTED_TYPES)[number];

const EXTENSIONS: Record<AcceptedImageType, readonly string[]> = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp'],
};

// Aliases some browsers and tools send for the same format.
const MIME_ALIASES: Partial<Record<string, AcceptedImageType>> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
};

// Decompression bombs: refuse images above ~50 megapixels before sharp decodes them.
const MAX_INPUT_PIXELS = 50_000_000;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The image type from the file's first bytes (magic numbers), or null. */
export function sniffImageType(bytes: Buffer): AcceptedImageType | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

const unsupported = (message = 'Upload a PNG, JPEG or WebP image.') =>
  new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', message);

export interface UploadedFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
}

/**
 * Accepts an upload only when its bytes are PNG/JPEG/WebP and its file extension and declared
 * MIME type agree with the bytes (docs/SECURITY.md §7). The file name is used for this check
 * only; it is never stored or used in a path.
 */
export function assertAcceptedImage(file: UploadedFile): AcceptedImageType {
  const type = sniffImageType(file.buffer);
  if (!type) throw unsupported();
  const ext = extname(file.originalname).toLowerCase();
  if (ext && !EXTENSIONS[type].includes(ext)) {
    throw unsupported('The file name does not match the image type.');
  }
  const mime = file.mimetype.toLowerCase();
  const declared = MIME_ALIASES[mime] ?? mime;
  if (declared && declared !== 'application/octet-stream' && declared !== type) {
    throw unsupported('The declared file type does not match the image.');
  }
  return type;
}

/**
 * Re-encodes an image to WebP at each width (never enlarging). Re-encoding drops metadata
 * (EXIF, GPS) and anything smuggled around the pixel data (polyglots). EXIF orientation is
 * applied first so photos stay upright.
 */
export async function renderWebpVariants(
  input: Buffer,
  widths: readonly number[],
): Promise<{ width: number; body: Buffer }[]> {
  const image = () => sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });
  try {
    const metadata = await image().metadata();
    if (!metadata.width || !metadata.height) throw unsupported();
    return await Promise.all(
      widths.map(async (width) => ({
        width,
        body: await image()
          .rotate()
          .resize({ width, withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer(),
      })),
    );
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw unsupported('The image could not be read. Try another file.');
  }
}

/**
 * Re-encodes an image in its own format (lesson resources keep their type): drops metadata and
 * anything smuggled around the pixel data, applies EXIF orientation. Size is unchanged.
 */
export async function reencodeImage(input: Buffer, type: AcceptedImageType): Promise<Buffer> {
  try {
    const image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).rotate();
    if (type === 'image/png') return await image.png({ compressionLevel: 9 }).toBuffer();
    if (type === 'image/jpeg') return await image.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
    return await image.webp({ quality: 90 }).toBuffer();
  } catch {
    throw unsupported('The image could not be read. Try another file.');
  }
}
