import type { VideoProvider, VideoStatus } from '@avp/shared';
import { Badge } from '../../components/ui/Badge';

export const VIDEO_STATUS_LABELS: Record<VideoStatus, string> = {
  PENDING_UPLOAD: 'Waiting for upload',
  PROCESSING: 'Processing',
  READY: 'Ready',
  ERROR: 'Failed',
};

export const VIDEO_PROVIDER_LABELS: Record<VideoProvider, string> = {
  CLOUDFLARE_STREAM: 'Cloudflare',
  YOUTUBE: 'YouTube',
};

const STATUS_VARIANTS = {
  PENDING_UPLOAD: 'neutral',
  PROCESSING: 'primary',
  READY: 'success',
  ERROR: 'danger',
} as const;

export function VideoStatusBadge({ status }: { status: VideoStatus }) {
  return <Badge variant={STATUS_VARIANTS[status]}>{VIDEO_STATUS_LABELS[status]}</Badge>;
}
