import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { Logger } from 'pino';
import {
  RESOURCE_IMAGE_MAX_BYTES,
  type AdminLessonResource,
  type UploadResourceFields,
} from '@avp/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { runTransaction } from '../../lib/transaction.js';
import type { StorageProvider } from '../../providers/storage/index.js';
import { AppError } from '../../utils/app-error.js';
import {
  attachmentDisposition,
  sanitizeDisplayFilename,
  titleFromFilename,
} from '../../utils/filename.js';
import { reencodeImage, type UploadedFile } from '../../utils/image.js';
import { assertAcceptedResource } from '../../utils/resource-file.js';
import { recordAudit } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth-context.js';
import { lockCourseRow, notFound } from '../courses/course-helpers.js';
import {
  assertCanAccessLesson,
  lessonForAccessSelect,
  lessonNotFound,
  type Viewer,
} from '../learning/access.service.js';

// Lesson resources (docs/PRD.md §4.12, SECURITY.md §7): admin upload/delete, student download.
// Storage keys are generated here (`resources/{courseId}/{uuid}.{ext}`); the uploaded name is
// kept only as sanitized display metadata. Downloads go through the single lesson-access rule.

/** Signed download links live 5 minutes (docs/SECURITY.md §7). */
export const RESOURCE_DOWNLOAD_URL_TTL_SECONDS = 300;

export interface ResourceServiceDeps {
  prisma: PrismaClient;
  storage: StorageProvider;
  logger: Logger;
}

const adminResourceSelect = {
  id: true,
  lessonId: true,
  title: true,
  kind: true,
  originalFilename: true,
  mimeType: true,
  sizeBytes: true,
  isDownloadable: true,
  position: true,
  createdAt: true,
} as const satisfies Prisma.LessonResourceSelect;

type AdminResourceRow = Prisma.LessonResourceGetPayload<{ select: typeof adminResourceSelect }>;

function toAdminResource(row: AdminResourceRow): AdminLessonResource {
  return {
    id: row.id,
    lessonId: row.lessonId,
    title: row.title,
    kind: row.kind,
    filename: row.originalFilename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    isDownloadable: row.isDownloadable,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
  };
}

export function newResourceKey(courseId: string, extension: string): string {
  return `resources/${courseId.toLowerCase()}/${randomUUID()}.${extension}`;
}

export type ResourceDownload =
  | { kind: 'redirect'; url: string }
  | {
      kind: 'stream';
      body: Readable;
      contentType: string;
      sizeBytes: number | null;
      contentDisposition: string;
    };

const resourceNotFound = () => notFound('Resource');

export function createResourceService({ prisma, storage, logger }: ResourceServiceDeps) {
  async function liveLesson(lessonId: string) {
    const lesson = await prisma.lesson.findFirst({
      where: { id: lessonId, archivedAt: null },
      select: { id: true, courseId: true },
    });
    if (!lesson) throw notFound('Lesson');
    return lesson;
  }

  function deleteFile(key: string): Promise<void> {
    return storage.delete(key).catch((err: unknown) => {
      logger.warn({ err, key }, 'Could not delete stored file');
    });
  }

  return {
    /** GET /admin/lessons/:lessonId/resources */
    async list(lessonId: string): Promise<AdminLessonResource[]> {
      await liveLesson(lessonId);
      const rows = await prisma.lessonResource.findMany({
        where: { lessonId },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        select: adminResourceSelect,
      });
      return rows.map(toAdminResource);
    },

    /**
     * POST /admin/lessons/:lessonId/resources — PDF/PNG/JPEG/WebP whose bytes, extension and
     * declared type agree. Images are re-encoded (metadata and polyglot payloads dropped) and
     * may be at most 5 MB; PDFs may use the whole upload limit (RESOURCE_MAX_MB).
     */
    async upload(
      auth: AuthContext,
      lessonId: string,
      file: UploadedFile,
      fields: UploadResourceFields,
      meta: RequestMeta,
    ): Promise<AdminLessonResource> {
      const lesson = await liveLesson(lessonId);
      const accepted = assertAcceptedResource(file);
      if (accepted.kind === 'IMAGE' && file.buffer.length > RESOURCE_IMAGE_MAX_BYTES) {
        throw new AppError(
          413,
          'PAYLOAD_TOO_LARGE',
          `Images can be at most ${RESOURCE_IMAGE_MAX_BYTES / 1024 / 1024} MB.`,
        );
      }
      const body =
        accepted.mimeType === 'application/pdf'
          ? file.buffer
          : await reencodeImage(file.buffer, accepted.mimeType);
      const filename = sanitizeDisplayFilename(file.originalname, accepted.extension);
      const key = newResourceKey(lesson.courseId, accepted.extension);
      await storage.put(key, body, { contentType: accepted.mimeType });
      try {
        const id = await runTransaction(prisma, async (tx) => {
          if (!(await lockCourseRow(tx, lesson.courseId))) throw notFound('Lesson');
          const fresh = await tx.lesson.findFirst({
            where: { id: lessonId, archivedAt: null },
            select: { id: true },
          });
          if (!fresh) throw notFound('Lesson');
          const position = await tx.lessonResource.count({ where: { lessonId } });
          const resource = await tx.lessonResource.create({
            data: {
              lessonId,
              title: fields.title ?? titleFromFilename(filename),
              kind: accepted.kind,
              storageKey: key,
              originalFilename: filename,
              mimeType: accepted.mimeType,
              sizeBytes: body.length,
              position,
            },
            select: { id: true },
          });
          await recordAudit(tx, {
            actorUserId: auth.user.id,
            action: 'resource.create',
            entityType: 'LessonResource',
            entityId: resource.id,
            metadata: {
              lessonId,
              courseId: lesson.courseId,
              mimeType: accepted.mimeType,
              sizeBytes: body.length,
            },
            meta,
          });
          return resource.id;
        });
        const row = await prisma.lessonResource.findUniqueOrThrow({
          where: { id },
          select: adminResourceSelect,
        });
        return toAdminResource(row);
      } catch (err) {
        await deleteFile(key);
        throw err;
      }
    },

    /** DELETE /admin/resources/:resourceId — the row first, then the stored file. */
    async remove(auth: AuthContext, resourceId: string, meta: RequestMeta): Promise<void> {
      const key = await runTransaction(prisma, async (tx) => {
        const resource = await tx.lessonResource.findUnique({
          where: { id: resourceId },
          select: { storageKey: true, lessonId: true, lesson: { select: { courseId: true } } },
        });
        if (!resource) throw resourceNotFound();
        await lockCourseRow(tx, resource.lesson.courseId);
        const deleted = await tx.lessonResource.deleteMany({ where: { id: resourceId } });
        if (deleted.count === 0) throw resourceNotFound();
        // Keep the remaining positions contiguous.
        const rest = await tx.lessonResource.findMany({
          where: { lessonId: resource.lessonId },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, position: true },
        });
        for (const [position, row] of rest.entries()) {
          if (row.position !== position) {
            await tx.lessonResource.update({ where: { id: row.id }, data: { position } });
          }
        }
        await recordAudit(tx, {
          actorUserId: auth.user.id,
          action: 'resource.delete',
          entityType: 'LessonResource',
          entityId: resourceId,
          metadata: { lessonId: resource.lessonId, courseId: resource.lesson.courseId },
          meta,
        });
        return resource.storageKey;
      });
      await deleteFile(key);
    },

    /**
     * GET /learn/resources/:resourceId/download — `assertCanAccessLesson` decides (preview
     * lessons are public, others need access; admins may download any live lesson's files).
     * Production: a 5-minute signed URL. Development (local disk): the file itself.
     */
    async download(viewer: Viewer, resourceId: string): Promise<ResourceDownload> {
      const resource = await prisma.lessonResource.findUnique({
        where: { id: resourceId },
        select: {
          storageKey: true,
          originalFilename: true,
          mimeType: true,
          isDownloadable: true,
          lesson: { select: lessonForAccessSelect },
        },
      });
      if (!resource?.isDownloadable) throw resourceNotFound();
      if (viewer.auth?.user.role === 'ADMIN') {
        if (resource.lesson.archivedAt !== null) throw lessonNotFound();
      } else {
        await assertCanAccessLesson(prisma, viewer, resource.lesson, new Date());
      }

      const contentDisposition = attachmentDisposition(resource.originalFilename);
      const url = await storage.signedDownloadUrl(resource.storageKey, {
        contentDisposition,
        contentType: resource.mimeType,
        expiresInSeconds: RESOURCE_DOWNLOAD_URL_TTL_SECONDS,
      });
      if (url) return { kind: 'redirect', url };

      const stored = await storage.stream(resource.storageKey);
      if (!stored) {
        logger.error({ resourceId }, 'Resource file missing from storage');
        throw resourceNotFound();
      }
      return {
        kind: 'stream',
        body: stored.body,
        // The type recorded at upload (validated), not whatever the store guesses.
        contentType: resource.mimeType,
        sizeBytes: stored.sizeBytes,
        contentDisposition,
      };
    },
  };
}

export type ResourceService = ReturnType<typeof createResourceService>;
