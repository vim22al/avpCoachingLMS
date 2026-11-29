import type { LearnLesson, LessonProgressResponse, PlaybackResponse } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { MonitorPlay, Pause, Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Skeleton';
import { isApiError } from '../../lib/api-client';
import { formatClock } from '../../lib/duration';
import { requestPlayback } from './api';
import { LearnErrorView } from './LearnErrorView';
import { cloudflareIframeSrc, createCloudflareAdapter } from './player/cloudflare';
import { createMockAdapter, type MockPlayerAdapter } from './player/mock';
import type { PlayerAdapter } from './player/types';
import { createYouTubeAdapter } from './player/youtube';
import { learnKeys } from './query-keys';
import { useProgressReporter } from './useProgressReporter';

// Cloudflare's documented iframe permissions; YouTube's embed needs the same set.
const PLAYER_ALLOW = 'accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture';

/** A Cloudflare token is renewed this long before it expires. */
export const PLAYBACK_REFRESH_MARGIN_MS = 60_000;
/** Never renew more often than this, even if the server sent a nearly expired token. */
const MIN_REFRESH_DELAY_MS = 30_000;
/** Attempts after a playback request failed for a passing reason (1 s, 2 s and 4 s later). */
const PLAYBACK_RETRIES = 3;

/**
 * A refusal that asking again won't change: signed out, no access, not found, not ready yet.
 * A dropped connection, 429 and 5xx (e.g. the video provider not answering) may well pass.
 */
function isRefusal(error: unknown): boolean {
  return isApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429;
}

type AdapterSink = (adapter: PlayerAdapter | null) => void;

/**
 * Creates the adapter once when the player mounts, hands it up and destroys it on unmount. The
 * parent remounts a player (via `key`) whenever its source changes.
 */
function useAdapter(
  create: () => Promise<PlayerAdapter> | null,
  onAdapter: AdapterSink,
  onFailure: () => void,
) {
  const createRef = useRef(create);
  const sinkRef = useRef({ onAdapter, onFailure });
  useEffect(() => {
    createRef.current = create;
    sinkRef.current = { onAdapter, onFailure };
  });

  useEffect(() => {
    let cancelled = false;
    let adapter: PlayerAdapter | null = null;
    const pending = createRef.current();
    pending?.then(
      (created) => {
        if (cancelled) {
          created.destroy();
          return;
        }
        adapter = created;
        sinkRef.current.onAdapter(created);
      },
      () => {
        if (!cancelled) sinkRef.current.onFailure();
      },
    );
    return () => {
      cancelled = true;
      if (adapter) {
        sinkRef.current.onAdapter(null);
        adapter.destroy();
      }
    };
  }, []);
}

interface ProviderPlayerProps {
  title: string;
  startSeconds: number;
  onAdapter: AdapterSink;
  onFailure: () => void;
}

function CloudflarePlayer({
  iframeUrl,
  autoplay,
  ...props
}: ProviderPlayerProps & { iframeUrl: string; autoplay: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  // Fixed for the life of this iframe; a renewed token remounts the player (key = iframeUrl).
  const [src] = useState(() => cloudflareIframeSrc(iframeUrl, props.startSeconds, autoplay));
  useAdapter(
    () => (ref.current ? createCloudflareAdapter(ref.current, props.startSeconds) : null),
    props.onAdapter,
    props.onFailure,
  );
  return (
    <iframe
      ref={ref}
      src={src}
      title={`Video player: ${props.title}`}
      allow={PLAYER_ALLOW}
      allowFullScreen
      className="size-full border-0"
    />
  );
}

function YouTubePlayer({ videoId, ...props }: ProviderPlayerProps & { videoId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useAdapter(
    () =>
      ref.current
        ? createYouTubeAdapter(ref.current, {
            videoId,
            startSeconds: props.startSeconds,
            title: `Video player: ${props.title}`,
          })
        : null,
    props.onAdapter,
    props.onFailure,
  );
  // The API replaces a child element with its iframe; React never renders into this div.
  return <div ref={ref} className="size-full [&_iframe]:size-full" />;
}

function useMockTime(adapter: MockPlayerAdapter) {
  const subscribe = useCallback(
    (notify: () => void) => {
      const offTime = adapter.onTimeUpdate(notify);
      const offPlay = adapter.onPlayPause(notify);
      return () => {
        offTime();
        offPlay();
      };
    },
    [adapter],
  );
  return useSyncExternalStore(
    subscribe,
    () => `${adapter.getCurrentTime()}:${adapter.isPlaying()}`,
  );
}

function MockPlayer({
  durationSeconds,
  ...props
}: ProviderPlayerProps & { durationSeconds: number | null }) {
  const [adapter] = useState(() => createMockAdapter(durationSeconds, props.startSeconds));
  useMockTime(adapter);
  // This component owns the adapter for its whole life, while useAdapter destroys what it was
  // handed whenever its effect re-runs (twice on mount under StrictMode). Destroying the real one
  // would drop this component's own time listeners, so the hand-out only pauses.
  useAdapter(
    () => Promise.resolve({ ...adapter, destroy: () => adapter.pause() }),
    props.onAdapter,
    props.onFailure,
  );
  const playing = adapter.isPlaying();

  return (
    <div className="flex size-full flex-col items-center justify-center gap-3 bg-background p-4 text-center">
      <MonitorPlay aria-hidden="true" className="size-8 text-muted" />
      <p className="font-semibold text-ink">Development player — no real video</p>
      <p className="text-sm text-muted tabular-nums" aria-live="off">
        <span className="sr-only">Position </span>
        {formatClock(adapter.getCurrentTime())} / {formatClock(adapter.durationSeconds)}
      </p>
      <Button
        variant="secondary"
        onClick={() => (playing ? adapter.pause() : adapter.play())}
        aria-label={playing ? 'Pause' : 'Play'}
      >
        {playing ? (
          <Pause aria-hidden="true" className="size-4" />
        ) : (
          <Play aria-hidden="true" className="size-4" />
        )}
        {playing ? 'Pause' : 'Play'}
      </Button>
    </div>
  );
}

/**
 * Renews a Cloudflare token shortly before it expires. The caller reloads the player at the
 * position it had reached. When a renewal fails (`failedAt` changes), it is tried again
 * MIN_REFRESH_DELAY_MS later while the current token keeps playing; after a refusal the caller
 * passes no playback, which stops renewing.
 */
function useTokenRenewal(
  playback: PlaybackResponse | undefined,
  failedAt: number,
  renew: () => void,
) {
  const renewRef = useRef(renew);
  useEffect(() => {
    renewRef.current = renew;
  });
  const expiresAt = playback?.provider === 'cloudflare' ? playback.expiresAt : null;
  useEffect(() => {
    if (!expiresAt) return;
    const expires = Date.parse(expiresAt);
    if (Number.isNaN(expires)) return;
    const delay = Math.max(MIN_REFRESH_DELAY_MS, expires - Date.now() - PLAYBACK_REFRESH_MARGIN_MS);
    const timer = setTimeout(() => renewRef.current(), delay);
    return () => clearTimeout(timer);
  }, [expiresAt, failedAt]);
}

interface LessonVideoProps {
  lesson: LearnLesson;
  courseHref: string;
  /** Enrolled students report progress; visitors watching a preview don't. */
  reportProgress: boolean;
  onProgress?: (result: LessonProgressResponse) => void;
}

/** The video of a lesson: playback from the server, the provider's player, progress reports. */
export function LessonVideo({ lesson, courseHref, reportProgress, onProgress }: LessonVideoProps) {
  const playback = useQuery({
    queryKey: learnKeys.playback(lesson.id),
    queryFn: () => requestPlayback(lesson.id),
    staleTime: Infinity,
    gcTime: 0,
    // With the default backoff: 1 s, 2 s, then 4 s apart. A refusal is final.
    retry: (failureCount, error) => failureCount < PLAYBACK_RETRIES && !isRefusal(error),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [adapter, setAdapter] = useState<PlayerAdapter | null>(null);
  const [trackingFailed, setTrackingFailed] = useState(false);
  // Where to start after a token renewal reloads the player (null: the server's resume point).
  const [restart, setRestart] = useState<{ at: number; playing: boolean } | null>(null);

  useProgressReporter({
    lessonId: lesson.id,
    adapter,
    enabled: reportProgress,
    onReport: onProgress,
  });

  // Signed out, access ended, video gone: nothing more to renew.
  const refused = playback.isError && isRefusal(playback.error);
  useTokenRenewal(
    refused ? undefined : playback.data,
    playback.isError ? playback.errorUpdatedAt : 0,
    () => {
      if (adapter) setRestart({ at: adapter.getCurrentTime(), playing: adapter.isPlaying() });
      void playback.refetch();
    },
  );

  if (playback.isPending) {
    return (
      <div role="status">
        <span className="sr-only">Loading the video</span>
        <Skeleton className="aspect-video w-full" />
      </div>
    );
  }

  const data = playback.data;
  // The error view is for when there is nothing to play, or the server refused. A renewal that
  // failed for a passing reason keeps the current player: its token still works for about a
  // minute, and the renewal is tried again.
  if (data === undefined || refused) {
    return (
      <LearnErrorView
        error={playback.error}
        courseHref={courseHref}
        compact
        onRetry={() => void playback.refetch()}
      />
    );
  }

  const startSeconds = restart?.at ?? data.resumePositionSeconds;
  const common = {
    title: data.title,
    startSeconds,
    onAdapter: setAdapter,
    onFailure: () => setTrackingFailed(true),
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="aspect-video w-full overflow-hidden rounded-lg bg-ink">
        {data.provider === 'cloudflare' ? (
          <CloudflarePlayer
            key={data.iframeUrl}
            iframeUrl={data.iframeUrl}
            autoplay={restart?.playing ?? false}
            {...common}
          />
        ) : data.provider === 'youtube' ? (
          <YouTubePlayer key={data.videoId} videoId={data.videoId} {...common} />
        ) : (
          <MockPlayer durationSeconds={data.durationSeconds} {...common} />
        )}
      </div>
      {trackingFailed && reportProgress && (
        <Alert variant="warning">
          The video plays, but your progress can't be saved right now. Reload the page to try again.
        </Alert>
      )}
    </div>
  );
}
