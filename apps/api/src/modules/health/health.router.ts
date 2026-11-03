import { Router } from 'express';
import type { HealthResponse } from '@avp/shared';

export interface HealthDeps {
  checkDatabase: () => Promise<void>;
}

/** Public health endpoints. They deliberately reveal nothing beyond up/down. */
export function createHealthRouter({ checkDatabase }: HealthDeps): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const body: HealthResponse = { status: 'ok' };
    res.json(body);
  });

  router.get('/ready', async (req, res) => {
    try {
      await checkDatabase();
      const body: HealthResponse = { status: 'ok' };
      res.json(body);
    } catch (err) {
      req.log.error({ err }, 'Readiness check failed');
      res.status(503).json({ status: 'unavailable' });
    }
  });

  return router;
}
