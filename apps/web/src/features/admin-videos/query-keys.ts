import type { AdminVideoListParams } from './api';

export const adminVideoKeys = {
  all: ['admin', 'videos'] as const,
  lists: ['admin', 'videos', 'list'] as const,
  list: (params: AdminVideoListParams) => ['admin', 'videos', 'list', params] as const,
  /** A preview's playback (signed for Cloudflare), per library video or lesson. */
  preview: (source: 'video' | 'lesson', sourceId: string) =>
    ['admin', 'videos', 'preview', source, sourceId] as const,
};
