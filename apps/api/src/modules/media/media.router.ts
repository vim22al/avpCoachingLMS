import { Router, type RequestHandler } from 'express';
import type { StorageProvider } from '../../providers/storage/index.js';
import { requestIdOf, sendError } from '../../middleware/error-handler.js';
import { isPublicMediaKey } from '../courses/course-media.js';

/**
 * GET /api/v1/media/<key> — serves public images (course thumbnails) from local storage.
 * Only keys of the exact generated shapes in `isPublicMediaKey` are served, so private files
 * (lesson resources, Phase 7) can never be fetched through this route and no request path is
 * ever used to build a file path. Keys are unique per upload, so responses are immutable.
 */
export function createMediaRouter(storage: StorageProvider): Router {
  const router = Router();

  const notFound: RequestHandler = (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    sendError(res, requestIdOf(req), 404, 'NOT_FOUND', 'File not found');
  };

  router.get('/*key', async (req, res, next) => {
    const segments = req.params.key;
    const key = segments.join('/');
    const object = isPublicMediaKey(key) ? await storage.get(key) : null;
    if (!object) {
      notFound(req, res, next);
      return;
    }
    res.setHeader('Content-Type', object.contentType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Length', String(object.body.length));
    res.end(object.body);
  });

  // Anything else under /media (other methods, no key) is also answered here, so a request is
  // never passed on to the API router and counted twice by the shared rate limiter.
  router.use(notFound);

  return router;
}
