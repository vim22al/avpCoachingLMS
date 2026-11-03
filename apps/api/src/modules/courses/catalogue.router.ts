import { Router } from 'express';
import {
  publicCourseListQuerySchema,
  type PaginatedResponse,
  type PublicCategory,
  type PublicCourseCard,
  type PublicCourseDetail,
} from '@avp/shared';
import { allowPublicCaching } from '../../middleware/public-cache.js';
import type { CatalogueService } from './catalogue.service.js';

// Public catalogue routers (docs/API.md §4). No session is needed and the bodies never depend
// on one, so successful anonymous responses may be cached briefly.

/** /courses */
export function createPublicCoursesRouter(catalogueService: CatalogueService): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const query = publicCourseListQuerySchema.parse(req.query);
    const body: PaginatedResponse<PublicCourseCard> = await catalogueService.listCourses(query);
    allowPublicCaching(req, res);
    res.json(body);
  });

  router.get('/:slug', async (req, res) => {
    const body: { data: PublicCourseDetail } = {
      data: await catalogueService.getCourse(req.params.slug),
    };
    allowPublicCaching(req, res);
    res.json(body);
  });

  return router;
}

/** /categories */
export function createPublicCategoriesRouter(catalogueService: CatalogueService): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const body: { data: PublicCategory[] } = { data: await catalogueService.listCategories() };
    allowPublicCaching(req, res);
    res.json(body);
  });

  return router;
}
