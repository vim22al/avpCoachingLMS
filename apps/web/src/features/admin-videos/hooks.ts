import type { AdminVideo, AdminVideoListResponse } from '@avp/shared';
import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import { adminCourseKeys } from '../admin-courses/query-keys';
import { fetchAdminVideos, type AdminVideoListParams } from './api';
import { adminVideoKeys } from './query-keys';

/** How often the library is refetched while a video is still uploading or processing. */
export const VIDEO_POLL_INTERVAL_MS = 15_000;

/**
 * True while the provider may still change the video's status on its own: processing, or
 * waiting for an upload whose link has not expired (an abandoned upload never changes).
 */
export function isVideoInProgress(video: AdminVideo, now = Date.now()): boolean {
  if (video.status === 'PROCESSING') return true;
  if (video.status !== 'PENDING_UPLOAD') return false;
  return video.uploadExpiresAt === null || Date.parse(video.uploadExpiresAt) > now;
}

function pollInterval(data: AdminVideoListResponse | undefined): number | false {
  return data?.data.some((video) => isVideoInProgress(video)) ? VIDEO_POLL_INTERVAL_MS : false;
}

/**
 * One page of the library. While a listed video is uploading or processing, the page is
 * refetched every 15 s (the webhook updates the server), and polling stops once none is.
 */
export function useAdminVideos(params: AdminVideoListParams) {
  return useQuery({
    queryKey: adminVideoKeys.list(params),
    queryFn: () => fetchAdminVideos(params),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => pollInterval(query.state.data),
  });
}

/**
 * After any library change: the video lists, and the course editors (their lessons show each
 * video's title and status), may now be out of date.
 */
export function invalidateVideoLists(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: adminVideoKeys.lists }),
    queryClient.invalidateQueries({ queryKey: adminCourseKeys.all }),
  ]);
}
