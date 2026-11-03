import type { AdminVideo, PlaybackResponse, VideoUploadResponse } from '@avp/shared';

// Fixtures shaped exactly like the shared video schemas.

const NOW = '2026-10-26T09:00:00.000Z';

export function adminVideo(overrides: Partial<AdminVideo> = {}): AdminVideo {
  return {
    id: 'video-1',
    title: 'Welcome to the course',
    provider: 'CLOUDFLARE_STREAM',
    status: 'READY',
    durationSeconds: 95,
    thumbnailUrl: null,
    errorReason: null,
    youtubeVideoId: null,
    lessonCount: 0,
    uploadExpiresAt: null,
    readyAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function uploadReservation(
  overrides: Partial<VideoUploadResponse> = {},
): VideoUploadResponse {
  return {
    video: adminVideo({ id: 'video-new', status: 'PENDING_UPLOAD', durationSeconds: null }),
    uploadUrl: 'https://upload.videodelivery.net/tus/abc123?tusv2=true',
    protocol: 'tus',
    expiresAt: '2026-10-26T09:30:00.000Z',
    ...overrides,
  };
}

const PLAYBACK_EXTRA = {
  title: 'Welcome to the course',
  durationSeconds: 95,
  resumePositionSeconds: 0,
};

export const cloudflarePlayback = {
  provider: 'cloudflare',
  token: 'signed-token',
  iframeUrl: 'https://customer-abc.cloudflarestream.com/signed-token/iframe',
  expiresAt: '2026-10-26T10:00:00.000Z',
  ...PLAYBACK_EXTRA,
} satisfies PlaybackResponse;

export const youtubePlayback = {
  provider: 'youtube',
  videoId: 'dQw4w9WgXcQ',
  embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
  ...PLAYBACK_EXTRA,
} satisfies PlaybackResponse;

export const mockPlayback = {
  provider: 'mock',
  expiresAt: '2026-10-26T10:00:00.000Z',
  ...PLAYBACK_EXTRA,
} satisfies PlaybackResponse;
