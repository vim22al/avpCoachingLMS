import { Router, type Request, type Response } from 'express';
import {
  adminStudentListQuerySchema,
  reactivateStudentRequestSchema,
  suspendStudentRequestSchema,
  type AdminStudentDetail,
  type AdminStudentListResponse,
  type RevokeSessionsResponse,
  type StudentEmailActionResponse,
} from '@avp/shared';
import { authOf } from '../../middleware/auth-guards.js';
import { requestMeta } from '../../utils/request-meta.js';
import { paramId } from '../courses/course-helpers.js';
import type { StudentService } from './students.service.js';

// docs/API.md §8 "Students". Mounted under /admin (role guard first); mutations are audit-logged.

const userId = (req: Request) => paramId(req, 'userId', 'Student');
const sessionId = (req: Request) => paramId(req, 'sessionId', 'Session');

/** /admin/students */
export function createAdminStudentsRouter(studentService: StudentService): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const query = adminStudentListQuerySchema.parse(req.query);
    const body: AdminStudentListResponse = await studentService.list(query);
    res.json(body);
  });

  router.get('/:userId', async (req, res) => {
    const body: { data: AdminStudentDetail } = { data: await studentService.get(userId(req)) };
    res.json(body);
  });

  router.post('/:userId/suspend', async (req, res) => {
    const id = userId(req);
    const input = suspendStudentRequestSchema.parse(req.body);
    const body: { data: AdminStudentDetail } = {
      data: await studentService.suspend(authOf(req), id, input, requestMeta(req)),
    };
    res.json(body);
  });

  router.post('/:userId/reactivate', async (req, res) => {
    const id = userId(req);
    const input = reactivateStudentRequestSchema.parse(req.body ?? {});
    const body: { data: AdminStudentDetail } = {
      data: await studentService.reactivate(authOf(req), id, input, requestMeta(req)),
    };
    res.json(body);
  });

  router.delete('/:userId/sessions', async (req, res) => {
    const body: { data: RevokeSessionsResponse } = {
      data: await studentService.revokeAllSessions(authOf(req), userId(req), requestMeta(req)),
    };
    res.json(body);
  });

  router.delete('/:userId/sessions/:sessionId', async (req, res) => {
    const id = userId(req);
    const body: { data: RevokeSessionsResponse } = {
      data: await studentService.revokeSession(authOf(req), id, sessionId(req), requestMeta(req)),
    };
    res.json(body);
  });

  const emailAction =
    (action: 'sendPasswordReset' | 'sendDeviceReset' | 'resendVerification') =>
    async (req: Request, res: Response) => {
      const body: { data: StudentEmailActionResponse } = {
        data: await studentService[action](authOf(req), userId(req), requestMeta(req)),
      };
      res.json(body);
    };

  router.post('/:userId/password-reset', emailAction('sendPasswordReset'));
  router.post('/:userId/device-reset', emailAction('sendDeviceReset'));
  router.post('/:userId/resend-verification', emailAction('resendVerification'));

  return router;
}
