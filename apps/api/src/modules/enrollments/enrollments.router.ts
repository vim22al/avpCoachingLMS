import { Router, type Request } from 'express';
import {
  adminEnrollmentListQuerySchema,
  createManualEnrollmentRequestSchema,
  extendEnrollmentRequestSchema,
  revokeEnrollmentRequestSchema,
  type AdminEnrollment,
} from '@avp/shared';
import { authOf } from '../../middleware/auth-guards.js';
import { requestMeta } from '../../utils/request-meta.js';
import { paramId } from '../courses/course-helpers.js';
import type { EnrollmentService } from './enrollments.service.js';

// docs/API.md §8 "Students" — enrollment management. Mounted under /admin (role guard first);
// every mutation is audit-logged by the service.

const enrollmentId = (req: Request) => paramId(req, 'enrollmentId', 'Enrollment');
const body = (data: AdminEnrollment): { data: AdminEnrollment } => ({ data });

/** /admin/enrollments */
export function createAdminEnrollmentsRouter(enrollmentService: EnrollmentService): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const query = adminEnrollmentListQuerySchema.parse(req.query);
    res.json(await enrollmentService.adminList(query));
  });

  router.post('/', async (req, res) => {
    const input = createManualEnrollmentRequestSchema.parse(req.body);
    res
      .status(201)
      .json(body(await enrollmentService.adminEnroll(authOf(req), input, requestMeta(req))));
  });

  router.post('/:enrollmentId/revoke', async (req, res) => {
    const id = enrollmentId(req);
    const input = revokeEnrollmentRequestSchema.parse(req.body);
    res.json(body(await enrollmentService.revoke(authOf(req), id, input, requestMeta(req))));
  });

  router.post('/:enrollmentId/extend', async (req, res) => {
    const id = enrollmentId(req);
    const input = extendEnrollmentRequestSchema.parse(req.body);
    res.json(body(await enrollmentService.extend(authOf(req), id, input, requestMeta(req))));
  });

  return router;
}
