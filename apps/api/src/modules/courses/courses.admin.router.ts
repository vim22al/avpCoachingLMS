import { Router } from 'express';
import {
  THUMBNAIL_FIELD_NAME,
  THUMBNAIL_MAX_BYTES,
  adminCourseListQuerySchema,
  createCategoryRequestSchema,
  createCourseRequestSchema,
  createLessonRequestSchema,
  createSectionRequestSchema,
  moveLessonRequestSchema,
  reorderCategoriesRequestSchema,
  reorderLessonsRequestSchema,
  reorderSectionsRequestSchema,
  updateCategoryRequestSchema,
  updateCourseRequestSchema,
  updateLessonRequestSchema,
  updateSectionRequestSchema,
  type AdminCategory,
  type AdminCourseDetail,
  type AdminLesson,
  type AdminSection,
} from '@avp/shared';
import { authOf } from '../../middleware/auth-guards.js';
import { singleFileUpload } from '../../middleware/upload.js';
import { AppError } from '../../utils/app-error.js';
import { requestMeta } from '../../utils/request-meta.js';
import type { CategoryService } from './categories.service.js';
import { paramId } from './course-helpers.js';
import type { CourseService } from './courses.service.js';
import type { CurriculumService } from './curriculum.service.js';

// Admin routers for the catalogue (docs/API.md §8). They are mounted under /admin, whose role
// guard has already run; every mutation is audit-logged by its service.

/** /admin/categories */
export function createAdminCategoriesRouter(categoryService: CategoryService): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const body: { data: AdminCategory[] } = { data: await categoryService.list() };
    res.json(body);
  });

  router.post('/', async (req, res) => {
    const input = createCategoryRequestSchema.parse(req.body);
    const body: { data: AdminCategory } = {
      data: await categoryService.create(authOf(req), input, requestMeta(req)),
    };
    res.status(201).json(body);
  });

  router.put('/order', async (req, res) => {
    const input = reorderCategoriesRequestSchema.parse(req.body);
    const body: { data: AdminCategory[] } = {
      data: await categoryService.reorder(authOf(req), input, requestMeta(req)),
    };
    res.json(body);
  });

  router.get('/:categoryId', async (req, res) => {
    const body: { data: AdminCategory } = {
      data: await categoryService.get(paramId(req, 'categoryId', 'Category')),
    };
    res.json(body);
  });

  router.patch('/:categoryId', async (req, res) => {
    const id = paramId(req, 'categoryId', 'Category');
    const input = updateCategoryRequestSchema.parse(req.body);
    const body: { data: AdminCategory } = {
      data: await categoryService.update(authOf(req), id, input, requestMeta(req)),
    };
    res.json(body);
  });

  router.delete('/:categoryId', async (req, res) => {
    const id = paramId(req, 'categoryId', 'Category');
    await categoryService.remove(authOf(req), id, requestMeta(req));
    res.status(204).end();
  });

  return router;
}

/** /admin/courses (+ the course-level curriculum routes). */
export function createAdminCoursesRouter(
  courseService: CourseService,
  curriculumService: CurriculumService,
): Router {
  const router = Router();
  const courseId = (req: Parameters<typeof paramId>[0]) => paramId(req, 'courseId', 'Course');
  const courseBody = (data: AdminCourseDetail): { data: AdminCourseDetail } => ({ data });

  router.get('/', async (req, res) => {
    const query = adminCourseListQuerySchema.parse(req.query);
    res.json(await courseService.list(query));
  });

  router.post('/', async (req, res) => {
    const input = createCourseRequestSchema.parse(req.body);
    const body: { data: AdminCourseDetail } = {
      data: await courseService.create(authOf(req), input, requestMeta(req)),
    };
    res.status(201).json(body);
  });

  router.get('/:courseId', async (req, res) => {
    res.json(courseBody(await courseService.get(courseId(req))));
  });

  router.patch('/:courseId', async (req, res) => {
    const id = courseId(req);
    const input = updateCourseRequestSchema.parse(req.body);
    res.json(courseBody(await courseService.update(authOf(req), id, input, requestMeta(req))));
  });

  router.delete('/:courseId', async (req, res) => {
    await courseService.remove(authOf(req), courseId(req), requestMeta(req));
    res.status(204).end();
  });

  router.post('/:courseId/publish', async (req, res) => {
    res.json(courseBody(await courseService.publish(authOf(req), courseId(req), requestMeta(req))));
  });

  router.post('/:courseId/unpublish', async (req, res) => {
    res.json(
      courseBody(await courseService.unpublish(authOf(req), courseId(req), requestMeta(req))),
    );
  });

  router.post('/:courseId/archive', async (req, res) => {
    res.json(courseBody(await courseService.archive(authOf(req), courseId(req), requestMeta(req))));
  });

  router.post(
    '/:courseId/thumbnail',
    // The id is checked before the body is read, so unknown courses never receive an upload.
    (req, _res, next) => {
      courseId(req);
      next();
    },
    singleFileUpload(THUMBNAIL_FIELD_NAME, THUMBNAIL_MAX_BYTES),
    async (req, res) => {
      if (!req.file) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Choose an image to upload.', [
          { path: THUMBNAIL_FIELD_NAME, message: 'Choose an image to upload' },
        ]);
      }
      res.json(
        courseBody(
          await courseService.setThumbnail(authOf(req), courseId(req), req.file, requestMeta(req)),
        ),
      );
    },
  );

  router.delete('/:courseId/thumbnail', async (req, res) => {
    res.json(
      courseBody(await courseService.removeThumbnail(authOf(req), courseId(req), requestMeta(req))),
    );
  });

  router.get('/:courseId/sections', async (req, res) => {
    const body: { data: AdminSection[] } = {
      data: await curriculumService.getCurriculum(courseId(req)),
    };
    res.json(body);
  });

  router.post('/:courseId/sections', async (req, res) => {
    const id = courseId(req);
    const input = createSectionRequestSchema.parse(req.body);
    const body: { data: AdminSection } = {
      data: await curriculumService.createSection(authOf(req), id, input, requestMeta(req)),
    };
    res.status(201).json(body);
  });

  router.put('/:courseId/sections/order', async (req, res) => {
    const id = courseId(req);
    const input = reorderSectionsRequestSchema.parse(req.body);
    const body: { data: AdminSection[] } = {
      data: await curriculumService.reorderSections(authOf(req), id, input, requestMeta(req)),
    };
    res.json(body);
  });

  return router;
}

/** /admin/sections */
export function createAdminSectionsRouter(curriculumService: CurriculumService): Router {
  const router = Router();
  const sectionId = (req: Parameters<typeof paramId>[0]) => paramId(req, 'sectionId', 'Section');

  router.patch('/:sectionId', async (req, res) => {
    const id = sectionId(req);
    const input = updateSectionRequestSchema.parse(req.body);
    const body: { data: AdminSection } = {
      data: await curriculumService.updateSection(authOf(req), id, input, requestMeta(req)),
    };
    res.json(body);
  });

  router.delete('/:sectionId', async (req, res) => {
    await curriculumService.deleteSection(authOf(req), sectionId(req), requestMeta(req));
    res.status(204).end();
  });

  router.post('/:sectionId/lessons', async (req, res) => {
    const id = sectionId(req);
    const input = createLessonRequestSchema.parse(req.body);
    const body: { data: AdminLesson } = {
      data: await curriculumService.createLesson(authOf(req), id, input, requestMeta(req)),
    };
    res.status(201).json(body);
  });

  router.put('/:sectionId/lessons/order', async (req, res) => {
    const id = sectionId(req);
    const input = reorderLessonsRequestSchema.parse(req.body);
    const body: { data: AdminSection[] } = {
      data: await curriculumService.reorderLessons(authOf(req), id, input, requestMeta(req)),
    };
    res.json(body);
  });

  return router;
}

/** /admin/lessons */
export function createAdminLessonsRouter(curriculumService: CurriculumService): Router {
  const router = Router();
  const lessonId = (req: Parameters<typeof paramId>[0]) => paramId(req, 'lessonId', 'Lesson');

  router.get('/:lessonId', async (req, res) => {
    const body: { data: AdminLesson } = {
      data: await curriculumService.getLesson(lessonId(req)),
    };
    res.json(body);
  });

  router.patch('/:lessonId', async (req, res) => {
    const id = lessonId(req);
    const input = updateLessonRequestSchema.parse(req.body);
    const body: { data: AdminLesson } = {
      data: await curriculumService.updateLesson(authOf(req), id, input, requestMeta(req)),
    };
    res.json(body);
  });

  router.delete('/:lessonId', async (req, res) => {
    await curriculumService.deleteLesson(authOf(req), lessonId(req), requestMeta(req));
    res.status(204).end();
  });

  router.post('/:lessonId/move', async (req, res) => {
    const id = lessonId(req);
    const input = moveLessonRequestSchema.parse(req.body);
    const body: { data: AdminSection[] } = {
      data: await curriculumService.moveLesson(authOf(req), id, input, requestMeta(req)),
    };
    res.json(body);
  });

  return router;
}
