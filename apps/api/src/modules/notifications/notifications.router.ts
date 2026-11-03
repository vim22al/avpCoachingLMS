import { Router } from 'express';
import {
  adminAnnouncementListQuerySchema,
  createAnnouncementRequestSchema,
  type AdminAnnouncement,
  type AdminAnnouncementListResponse,
} from '@avp/shared';
import { authOf } from '../../middleware/auth-guards.js';
import { requestMeta } from '../../utils/request-meta.js';
import type { NotificationService } from './notifications.service.js';

/** /admin/announcements */
export function createAdminAnnouncementsRouter(notificationService: NotificationService): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    const query = adminAnnouncementListQuerySchema.parse(req.query);
    const body: AdminAnnouncementListResponse = await notificationService.listAnnouncements(query);
    res.json(body);
  });
  router.post('/', async (req, res) => {
    const input = createAnnouncementRequestSchema.parse(req.body);
    const body: { data: AdminAnnouncement } = {
      data: await notificationService.createAnnouncement(authOf(req), input, requestMeta(req)),
    };
    res.status(201).json(body);
  });
  return router;
}
