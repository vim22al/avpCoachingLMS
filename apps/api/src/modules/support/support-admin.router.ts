import { Router, type Request } from 'express';
import {
  adminTicketListQuerySchema,
  adminTicketReplyRequestSchema,
  updateTicketRequestSchema,
  type AdminTicketDetail,
  type AdminTicketListResponse,
} from '@avp/shared';
import { authOf } from '../../middleware/auth-guards.js';
import { requestMeta } from '../../utils/request-meta.js';
import { paramId } from '../courses/course-helpers.js';
import type { SupportAdminService } from './support-admin.service.js';

// docs/API.md §8 GET/PATCH /admin/support/tickets[/:id], POST /:id/messages.

const ticketId = (req: Request) => paramId(req, 'ticketId', 'Ticket');
const send = (data: AdminTicketDetail): { data: AdminTicketDetail } => ({ data });

/** /admin/support */
export function createAdminSupportRouter(supportAdminService: SupportAdminService): Router {
  const router = Router();

  router.get('/tickets', async (req, res) => {
    const query = adminTicketListQuerySchema.parse(req.query);
    const body: AdminTicketListResponse = await supportAdminService.list(query);
    res.json(body);
  });

  router.get('/tickets/:ticketId', async (req, res) => {
    res.json(send(await supportAdminService.get(ticketId(req))));
  });

  router.post('/tickets/:ticketId/messages', async (req, res) => {
    const id = ticketId(req);
    const input = adminTicketReplyRequestSchema.parse(req.body);
    res
      .status(201)
      .json(send(await supportAdminService.reply(authOf(req), id, input, requestMeta(req))));
  });

  router.patch('/tickets/:ticketId', async (req, res) => {
    const id = ticketId(req);
    const input = updateTicketRequestSchema.parse(req.body);
    res.json(send(await supportAdminService.update(authOf(req), id, input, requestMeta(req))));
  });

  return router;
}
