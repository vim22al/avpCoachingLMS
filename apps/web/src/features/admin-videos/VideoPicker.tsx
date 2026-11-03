import type { AdminLessonVideo, AdminVideo } from '@avp/shared';
import { ExternalLink, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import { formatClock } from '../../lib/duration';
import { useAdminVideos } from './hooks';
import { VIDEO_PROVIDER_LABELS, VideoStatusBadge } from './labels';

export const VIDEO_PICKER_PAGE_SIZE = 10;
const SEARCH_DELAY_MS = 300;

function toLessonVideo(video: AdminVideo): AdminLessonVideo {
  return {
    id: video.id,
    title: video.title,
    provider: video.provider,
    status: video.status,
    durationSeconds: video.durationSeconds,
  };
}

function VideoSummary({ video }: { video: AdminLessonVideo }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="font-medium break-words text-ink">{video.title}</span>
      <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
        {VIDEO_PROVIDER_LABELS[video.provider]}
        <VideoStatusBadge status={video.status} />
        {video.durationSeconds !== null && (
          <span className="tabular-nums">{formatClock(video.durationSeconds)}</span>
        )}
      </span>
    </span>
  );
}

/** Searches the library (as the admin types) and lists matches to choose from. */
function LibrarySearch({
  selectedId,
  onChoose,
}: {
  selectedId: string | null;
  onChoose: (video: AdminVideo) => void;
}) {
  const inputId = useId();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim().slice(0, 100)), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const videos = useAdminVideos({ q: q || undefined, pageSize: VIDEO_PICKER_PAGE_SIZE });
  const rows = videos.data?.data ?? [];

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="text-sm font-medium text-ink">
          Search the video library
        </label>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-3 left-3 size-5 text-muted"
          />
          <Input
            id={inputId}
            type="search"
            className="pl-10"
            maxLength={100}
            value={text}
            onChange={(event) => setText(event.target.value)}
            // This sits inside the lesson form: Enter searches instead of saving the lesson.
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
          />
        </div>
      </div>
      {videos.isPending ? (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">Loading videos</span>
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : videos.isError ? (
        <p role="alert" className="text-sm text-danger">
          We couldn&apos;t load the videos.{' '}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => void videos.refetch()}
          >
            Try again
          </button>
        </p>
      ) : rows.length === 0 ? (
        <p role="status" className="text-sm text-muted">
          {q ? 'No videos match this search.' : 'The video library is empty.'}
        </p>
      ) : (
        <ul
          aria-label="Videos in the library"
          aria-busy={videos.isPlaceholderData || undefined}
          className="flex flex-col divide-y divide-border"
        >
          {rows.map((video) => (
            <li key={video.id} className="flex items-center gap-3 py-2">
              <VideoSummary video={video} />
              <Button
                variant="secondary"
                size="sm"
                disabled={video.id === selectedId}
                onClick={() => onChoose(video)}
                aria-label={`Choose video “${video.title}”`}
              >
                {video.id === selectedId ? 'Chosen' : 'Choose'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {videos.data && videos.data.meta.total > rows.length && (
        <p className="text-xs text-muted">
          Showing the {rows.length} newest matches. Search by title to find others.
        </p>
      )}
    </div>
  );
}

/**
 * Picks a lesson's video from the library, or removes it. The choice is saved with the rest of
 * the lesson form (`videoAssetId`).
 */
export function VideoPicker({
  value,
  onChange,
  error,
}: {
  value: AdminLessonVideo | null;
  onChange: (video: AdminLessonVideo | null) => void;
  error?: string;
}) {
  const [searching, setSearching] = useState(false);
  const errorId = useId();
  // Choosing or removing replaces the focused button: focus moves to the current choice.
  const currentRef = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    currentRef.current?.focus();
  }, [value, searching]);

  const choose = (video: AdminLessonVideo | null) => {
    refocus.current = true;
    onChange(video);
    setSearching(false);
  };

  return (
    <fieldset
      className="flex flex-col gap-3"
      aria-describedby={error ? errorId : undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className="mb-1.5 text-sm font-medium text-ink">Video</legend>
      <div ref={currentRef} tabIndex={-1} className="outline-none">
        {value ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background p-3">
            <VideoSummary video={value} />
            <span className="flex gap-1">
              <Button variant="ghost" size="sm" onClick={() => setSearching((open) => !open)}>
                {searching ? 'Close search' : 'Change'}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => choose(null)}>
                Remove
              </Button>
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex-1 text-sm text-muted">No video chosen yet.</p>
            {!searching && (
              <Button variant="secondary" size="sm" onClick={() => setSearching(true)}>
                Choose a video
              </Button>
            )}
          </div>
        )}
      </div>
      {value?.provider === 'YOUTUBE' && (
        <p className="text-sm text-warning">
          Anyone with the link can watch a YouTube video. The curriculum asks you to confirm this
          before a paid course can be published.
        </p>
      )}
      {value && value.status !== 'READY' && (
        <p className="text-sm text-muted">Students can watch it once it is ready.</p>
      )}
      {searching && (
        <LibrarySearch
          selectedId={value?.id ?? null}
          onChoose={(video) => choose(toLessonVideo(video))}
        />
      )}
      <p className="text-sm text-muted">
        New videos are uploaded in the{' '}
        <Link
          to="/admin/videos"
          target="_blank"
          rel="noopener"
          className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
        >
          video library
          <ExternalLink aria-hidden="true" className="size-3.5" />
          <span className="sr-only">(opens in a new tab)</span>
        </Link>
        .
      </p>
      {error && (
        <p id={errorId} className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}
