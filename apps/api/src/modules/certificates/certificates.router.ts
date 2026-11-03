import { Router, type Request } from 'express';
import {
  adminCertificateListQuerySchema,
  certificateNumberSchema,
  revokeCertificateRequestSchema,
  type AdminCertificate,
  type AdminCertificateListResponse,
  type CertificateDetail,
  type CertificateVerification,
  type MyCertificate,
} from '@avp/shared';
import { authOf, requireAuth } from '../../middleware/auth-guards.js';
import { requestMeta } from '../../utils/request-meta.js';
import { notFound, paramId } from '../courses/course-helpers.js';
import { featureGate } from '../settings/feature-flags.js';
import type { CertificateService } from './certificates.service.js';

// Certificate routes (docs/API.md §4 verification, §9). Student and admin routes answer 404
// while the `certificates` flag is off; public verification of issued certificates does not.

const certificateId = (req: Request) => paramId(req, 'certificateId', 'Certificate');

/** /certificates — public verification (not cached: a revocation must show at once). */
export function createPublicCertificatesRouter(certificateService: CertificateService): Router {
  const router = Router();
  router.get('/:number', async (req, res) => {
    const parsed = certificateNumberSchema.safeParse(req.params.number);
    if (!parsed.success) throw notFound('Certificate');
    const body: { data: CertificateVerification } = {
      data: await certificateService.verify(parsed.data),
    };
    res.json(body);
  });
  return router;
}

/** /me/certificates */
export function createMyCertificatesRouter(certificateService: CertificateService): Router {
  const router = Router();
  const gate = featureGate(certificateService.ensureEnabled);
  router.get('/certificates', gate, requireAuth, async (req, res) => {
    const body: { data: MyCertificate[] } = {
      data: await certificateService.listMine(authOf(req)),
    };
    res.json(body);
  });
  router.get('/certificates/:certificateId', gate, requireAuth, async (req, res) => {
    const body: { data: CertificateDetail } = {
      data: await certificateService.getMine(authOf(req), certificateId(req)),
    };
    res.json(body);
  });
  return router;
}

/** /admin/certificates */
export function createAdminCertificatesRouter(certificateService: CertificateService): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    await certificateService.ensureEnabled();
    const query = adminCertificateListQuerySchema.parse(req.query);
    const body: AdminCertificateListResponse = await certificateService.adminList(query);
    res.json(body);
  });
  router.post('/:certificateId/revoke', async (req, res) => {
    const id = certificateId(req);
    await certificateService.ensureEnabled();
    const input = revokeCertificateRequestSchema.parse(req.body);
    const body: { data: AdminCertificate } = {
      data: await certificateService.revoke(authOf(req), id, input, requestMeta(req)),
    };
    res.json(body);
  });
  return router;
}
