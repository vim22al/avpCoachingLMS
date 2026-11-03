import type { AdminVideo } from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { toIso } from '../courses/course-helpers.js';

// Admin video library rows. `providerVideoId` is read only to show YouTube ids (public anyway);
// a Cloudflare uid never leaves the server.

export const adminVideoSelect = {
  id: true,
  title: true,
  provider: true,
  providerVideoId: true,
  status: true,
  durationSeconds: true,
  thumbnailUrl: true,
  errorReason: true,
  uploadExpiresAt: true,
  readyAt: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { lessons: { where: { archivedAt: null } } } },
} as const satisfies Prisma.VideoAssetSelect;

export type AdminVideoRow = Prisma.VideoAssetGetPayload<{ select: typeof adminVideoSelect }>;

export function toAdminVideo(row: AdminVideoRow): AdminVideo {
  return {
    id: row.id,
    title: row.title,
    provider: row.provider,
    status: row.status,
    durationSeconds: row.durationSeconds,
    thumbnailUrl: row.thumbnailUrl,
    errorReason: row.errorReason,
    youtubeVideoId: row.provider === 'YOUTUBE' ? row.providerVideoId : null,
    lessonCount: row._count.lessons,
    uploadExpiresAt: toIso(row.uploadExpiresAt),
    readyAt: toIso(row.readyAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
