import type { RequestHandler } from 'express';
import multer from 'multer';
import { AppError } from '../utils/app-error.js';

/**
 * Parses a multipart body with exactly one file in `field`, kept in memory (images are small and
 * are re-encoded before anything is stored). Mount it after the role guard so anonymous
 * requests are rejected before any upload is read. Too large → 413 PAYLOAD_TOO_LARGE.
 */
export function singleFileUpload(field: string, maxBytes: number): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(),
    // Browsers send file names as raw UTF-8; busboy's default (latin1) would garble them.
    defParamCharset: 'utf8',
    limits: { fileSize: maxBytes, files: 1, fields: 5, parts: 6, fieldSize: 1024 },
  }).single(field);

  return (req, res, next) => {
    upload(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          next(
            new AppError(
              413,
              'PAYLOAD_TOO_LARGE',
              `The file is too large (max ${Math.floor(maxBytes / 1024 / 1024)} MB).`,
            ),
          );
          return;
        }
        next(
          new AppError(400, 'VALIDATION_ERROR', 'Upload exactly one file.', [
            { path: field, message: 'Upload exactly one file' },
          ]),
        );
        return;
      }
      // Malformed multipart bodies (busboy errors) are client errors too.
      next(new AppError(400, 'VALIDATION_ERROR', 'The upload could not be read.'));
    });
  };
}
