import { Router, type Request } from 'express';
import {
  RESOURCE_FIELD_NAME,
  uploadResourceFieldsSchema,
  type AdminLessonResource,
} from '@avp/shared';
import { authOf } from '../../middleware/auth-guards.js';
import { singleFileUpload } from '../../middleware/upload.js';
import { AppError } from '../../utils/app-error.js';
import { requestMeta } from '../../utils/request-meta.js';
import { paramId } from '../courses/course-helpers.js';
import type { ResourceService } from './resources.service.js';

// docs/API.md §8 — lesson resources. Mounted under /admin (role guard first, so anonymous and
// student requests are refused before any upload is read). Mutations are audit-logged.

const lessonId = (req: Request) => paramId(req, 'lessonId', 'Lesson');
const resourceId = (req: Request) => paramId(req, 'resourceId', 'Resource');

/** /admin/lessons/:lessonId/resources */
export function createAdminLessonResourcesRouter(
  resourceService: ResourceService,
  maxBytes: number,
): Router {
  const router = Router();

  router.get('/:lessonId/resources', async (req, res) => {
    const body: { data: AdminLessonResource[] } = {
      data: await resourceService.list(lessonId(req)),
    };
    res.json(body);
  });

  router.post(
    '/:lessonId/resources',
    // The id is checked before the body is read, so malformed ids never receive an upload.
    (req, _res, next) => {
      lessonId(req);
      next();
    },
    singleFileUpload(RESOURCE_FIELD_NAME, maxBytes),
    async (req, res) => {
      if (!req.file) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Choose a file to upload.', [
          { path: RESOURCE_FIELD_NAME, message: 'Choose a file to upload' },
        ]);
      }
      const fields = uploadResourceFieldsSchema.parse({ ...(req.body as object | undefined) });
      const body: { data: AdminLessonResource } = {
        data: await resourceService.upload(
          authOf(req),
          lessonId(req),
          req.file,
          fields,
          requestMeta(req),
        ),
      };
      res.status(201).json(body);
    },
  );

  return router;
}

/** /admin/resources/:resourceId */
export function createAdminResourcesRouter(resourceService: ResourceService): Router {
  const router = Router();
  router.delete('/:resourceId', async (req, res) => {
    await resourceService.remove(authOf(req), resourceId(req), requestMeta(req));
    res.status(204).end();
  });
  return router;
}
