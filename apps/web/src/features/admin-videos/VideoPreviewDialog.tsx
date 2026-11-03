import type { PlaybackResponse } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { MonitorPlay } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Skeleton } from '../../components/ui/Skeleton';
import { errorMessage } from '../../lib/form-errors';
import { previewLessonPlayback, previewVideoPlayback } from './api';
import { adminVideoKeys } from './query-keys';

/** What to preview: a library video, or the video attached to a lesson. */
export type PreviewSource = { kind: 'video'; id: string } | { kind: 'lesson'; id: string };

// Cloudflare's documented iframe permissions; YouTube's embed needs the same set.
const PLAYER_ALLOW = 'accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture';

export const SIGNED_LINK_NOTE =
  'Uploaded videos play through short-lived signed links, which stop casual link sharing. No website can stop screen recording or downloading tools.';

function Player({ playback }: { playback: PlaybackResponse }) {
  if (playback.provider === 'mock') {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-background p-4 text-center">
        <MonitorPlay aria-hidden="true" className="size-8 text-muted" />
        <p className="font-semibold text-ink">Development mode — no real video</p>
        <p className="text-sm text-muted">
          Videos are not sent to Cloudflare Stream in development, so there is nothing to play.
        </p>
      </div>
    );
  }
  const src = playback.provider === 'cloudflare' ? playback.iframeUrl : playback.embedUrl;
  return (
    <div className="aspect-video w-full overflow-hidden rounded-lg bg-ink">
      <iframe
        src={src}
        title={`Video player: ${playback.title}`}
        allow={PLAYER_ALLOW}
        allowFullScreen
        className="size-full border-0"
      />
    </div>
  );
}

/**
 * Plays a video for an admin. Each opening asks the server for fresh playback (a signed link
 * for Cloudflare), which is never cached once the dialog closes.
 */
export function VideoPreviewDialog({
  source,
  title,
  onClose,
}: {
  source: PreviewSource;
  /** The video or lesson title, for the dialog heading. */
  title: string;
  onClose: () => void;
}) {
  const playback = useQuery({
    queryKey: adminVideoKeys.preview(source.kind, source.id),
    queryFn: () =>
      source.kind === 'video' ? previewVideoPlayback(source.id) : previewLessonPlayback(source.id),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  return (
    <Dialog open title={`Preview: ${title}`} onClose={onClose}>
      {playback.isPending ? (
        <div role="status">
          <span className="sr-only">Loading the video</span>
          <Skeleton className="aspect-video w-full" />
        </div>
      ) : playback.isError ? (
        <Alert variant="error" title="The video can't be played">
          {errorMessage(playback.error)}
        </Alert>
      ) : (
        <>
          <Player playback={playback.data} />
          <p className="text-sm text-muted">
            {playback.data.provider === 'youtube'
              ? 'YouTube videos are not private: anyone with the link can watch them.'
              : SIGNED_LINK_NOTE}
          </p>
        </>
      )}
      <div className="flex justify-end">
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  );
}
