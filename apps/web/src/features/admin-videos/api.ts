import type {
  AdminVideo,
  AdminVideoListResponse,
  CreateVideoUploadRequest,
  CreateYoutubeVideoRequest,
  PlaybackResponse,
  UpdateVideoRequest,
  VideoProvider,
  VideoStatus,
  VideoUploadResponse,
} from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';

// The admin video library (docs/API.md §8 "Videos"). Mutations are CSRF-protected by apiRequest
// and audit-logged by the server. The provider's own video id never reaches the browser.

const id = (value: string) => encodeURIComponent(value);

export interface AdminVideoListParams {
  q?: string;
  status?: VideoStatus;
  provider?: VideoProvider;
  page?: number;
  pageSize?: number;
}

export function fetchAdminVideos(params: AdminVideoListParams): Promise<AdminVideoListResponse> {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.status) search.set('status', params.status);
  if (params.provider) search.set('provider', params.provider);
  if (params.page && params.page > 1) search.set('page', String(params.page));
  if (params.pageSize) search.set('pageSize', String(params.pageSize));
  const text = search.toString();
  return apiRequest<AdminVideoListResponse>(`/admin/videos${text ? `?${text}` : ''}`);
}

/** Reserves a one-time upload link for one file; the bytes go straight to the provider. */
export function createVideoUpload(input: CreateVideoUploadRequest): Promise<VideoUploadResponse> {
  return apiData<VideoUploadResponse>('/admin/videos/uploads', { method: 'POST', json: input });
}

export function createYoutubeVideo(input: CreateYoutubeVideoRequest): Promise<AdminVideo> {
  return apiData<AdminVideo>('/admin/videos/youtube', { method: 'POST', json: input });
}

export function updateVideo(videoId: string, input: UpdateVideoRequest): Promise<AdminVideo> {
  return apiData<AdminVideo>(`/admin/videos/${id(videoId)}`, { method: 'PATCH', json: input });
}

/** Asks the provider for the video's current state ("Check status"). */
export function refreshVideo(videoId: string): Promise<AdminVideo> {
  return apiData<AdminVideo>(`/admin/videos/${id(videoId)}/refresh`, { method: 'POST' });
}

export function deleteVideo(videoId: string): Promise<void> {
  return apiRequest(`/admin/videos/${id(videoId)}`, { method: 'DELETE' });
}

/** Short-lived playback for an admin preview of a library video. */
export function previewVideoPlayback(videoId: string): Promise<PlaybackResponse> {
  return apiData<PlaybackResponse>(`/admin/videos/${id(videoId)}/preview-playback`, {
    method: 'POST',
  });
}

/** Short-lived playback for an admin preview of a lesson's video. */
export function previewLessonPlayback(lessonId: string): Promise<PlaybackResponse> {
  return apiData<PlaybackResponse>(`/admin/lessons/${id(lessonId)}/preview-playback`, {
    method: 'POST',
  });
}
