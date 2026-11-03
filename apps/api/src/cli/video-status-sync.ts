// The `video-status-sync` job (docs/ARCHITECTURE.md §8): asks Cloudflare Stream about uploads
// and processing videos the webhook has not settled yet. Safe to run at any time; run it from
// cron every ~10 minutes, from apps/api:
//   development:  npm run jobs:video-status-sync
//   production:   npm run jobs:video-status-sync:dist   (after `npm run build`)
import { parseEnv } from '../config/env.js';
import { loadEnvFile } from '../config/load-env.js';
import { createLogger } from '../config/logger.js';
import { createPrismaClient } from '../lib/prisma.js';
import { createVideoService } from '../modules/videos/videos.service.js';
import { createVideoProvider } from '../providers/video/index.js';

loadEnvFile();
const env = parseEnv(process.env);
const logger = createLogger(env);
const prisma = createPrismaClient(env);

try {
  const videoService = createVideoService({
    prisma,
    provider: createVideoProvider(env),
    logger,
    env,
  });
  const result = await videoService.syncUnsettled();
  logger.info(result, 'video-status-sync finished');
  process.exitCode = result.failed > 0 ? 1 : 0;
} catch (err) {
  logger.error({ err }, 'video-status-sync failed');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
