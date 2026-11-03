import type { AdminVideo, VideoProvider, VideoStatus } from '@avp/shared';
import { MAX_PAGE, VIDEO_PROVIDERS, VIDEO_STATUSES } from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link2, Pencil, Play, RefreshCw, Search, Trash2, Upload } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Select } from '../../components/ui/Input';
import { Pagination } from '../../components/ui/Pagination';
import { Table, type TableColumn } from '../../components/ui/Table';
import { deleteVideo, refreshVideo } from '../../features/admin-videos/api';
import { invalidateVideoLists, useAdminVideos } from '../../features/admin-videos/hooks';
import {
  VIDEO_PROVIDER_LABELS,
  VIDEO_STATUS_LABELS,
  VideoStatusBadge,
} from '../../features/admin-videos/labels';
import { UploadVideoDialog } from '../../features/admin-videos/UploadVideoDialog';
import { EditVideoDialog, YoutubeVideoDialog } from '../../features/admin-videos/VideoDialogs';
import {
  SIGNED_LINK_NOTE,
  VideoPreviewDialog,
} from '../../features/admin-videos/VideoPreviewDialog';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { cn } from '../../lib/cn';
import { formatDateTime } from '../../lib/dates';
import { formatClock, pluralize } from '../../lib/duration';
import { errorMessage } from '../../lib/form-errors';

export const ADMIN_VIDEO_PAGE_SIZE = 20;

type DialogState =
  | { kind: 'upload' }
  | { kind: 'youtube' }
  | { kind: 'preview'; video: AdminVideo }
  | { kind: 'edit'; video: AdminVideo }
  | { kind: 'delete'; video: AdminVideo }
  | null;

function isStatus(value: string | null): value is VideoStatus {
  return (VIDEO_STATUSES as readonly (string | null)[]).includes(value);
}

function isProvider(value: string | null): value is VideoProvider {
  return (VIDEO_PROVIDERS as readonly (string | null)[]).includes(value);
}

/** Reads the filters from the URL, ignoring anything malformed. */
function readParams(searchParams: URLSearchParams) {
  const status = searchParams.get('status');
  const provider = searchParams.get('provider');
  const page = Number(searchParams.get('page'));
  return {
    q: searchParams.get('q')?.trim().slice(0, 100) ?? '',
    status: isStatus(status) ? status : undefined,
    provider: isProvider(provider) ? provider : undefined,
    page: Number.isInteger(page) && page > 1 ? Math.min(page, MAX_PAGE) : 1,
  };
}

function VideoActions({
  video,
  checking,
  onCheck,
  openDialog,
}: {
  video: AdminVideo;
  checking: boolean;
  onCheck: () => void;
  openDialog: (dialog: DialogState) => void;
}) {
  const label = `video “${video.title}”`;
  return (
    <span className="inline-flex flex-wrap justify-end gap-1 md:justify-start">
      {video.status === 'READY' && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => openDialog({ kind: 'preview', video })}
          aria-label={`Preview ${label}`}
        >
          <Play aria-hidden="true" className="size-4" />
          <span className="hidden sm:inline">Preview</span>
        </Button>
      )}
      {video.status !== 'READY' && video.provider === 'CLOUDFLARE_STREAM' && (
        <Button
          variant="ghost"
          size="sm"
          loading={checking}
          onClick={onCheck}
          aria-label={`Check status of ${label}`}
        >
          {!checking && <RefreshCw aria-hidden="true" className="size-4" />}
          <span className="hidden sm:inline">Check status</span>
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => openDialog({ kind: 'edit', video })}
        aria-label={`${video.provider === 'YOUTUBE' ? 'Edit' : 'Rename'} ${label}`}
      >
        <Pencil aria-hidden="true" className="size-4" />
        <span className="hidden sm:inline">{video.provider === 'YOUTUBE' ? 'Edit' : 'Rename'}</span>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => openDialog({ kind: 'delete', video })}
        aria-label={`Delete ${label}`}
      >
        <Trash2 aria-hidden="true" className="size-4" />
        <span className="hidden sm:inline">Delete</span>
      </Button>
    </span>
  );
}

export function AdminVideosPage() {
  usePageTitle('Videos');
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = readParams(searchParams);
  const [dialog, setDialog] = useState<DialogState>(null);
  const filtered = params.q !== '' || params.status !== undefined || params.provider !== undefined;
  const closeDialog = () => setDialog(null);

  const videos = useAdminVideos({ ...params, pageSize: ADMIN_VIDEO_PAGE_SIZE });

  // A page past the end (e.g. after deleting the last video on it) is not "no videos".
  const pastLastPage = videos.data?.data.length === 0 && videos.data.meta.total > 0;

  const check = useMutation({
    mutationFn: refreshVideo,
    onSuccess: async (video) => {
      toast({
        variant: video.status === 'ERROR' ? 'error' : 'success',
        title: `${video.title}: ${VIDEO_STATUS_LABELS[video.status]}`,
        description: video.status === 'ERROR' ? (video.errorReason ?? undefined) : undefined,
      });
      await invalidateVideoLists(queryClient);
    },
    onError: (error) =>
      toast({
        variant: 'error',
        title: 'Could not check the video',
        description: errorMessage(error),
      }),
  });

  const remove = useMutation({
    mutationFn: deleteVideo,
    onSuccess: async () => {
      toast({ variant: 'success', title: 'Video deleted' });
      closeDialog();
      await invalidateVideoLists(queryClient);
    },
  });

  const openDialog = (next: DialogState) => {
    if (next?.kind === 'delete') remove.reset();
    setDialog(next);
  };

  const update = (changes: Partial<Record<'q' | 'status' | 'provider', string>>) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      next.delete('page');
      return next;
    });
  };

  const hrefForPage = (page: number) => {
    const next = new URLSearchParams(searchParams);
    if (page > 1) next.set('page', String(page));
    else next.delete('page');
    const text = next.toString();
    return text ? `/admin/videos?${text}` : '/admin/videos';
  };

  const columns: TableColumn<AdminVideo>[] = [
    {
      key: 'title',
      header: 'Video',
      render: (row) => <span className="font-semibold break-words">{row.title}</span>,
    },
    {
      key: 'provider',
      header: 'Source',
      render: (row) => VIDEO_PROVIDER_LABELS[row.provider],
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span className="flex flex-col items-end gap-1 md:items-start">
          <VideoStatusBadge status={row.status} />
          {row.status === 'ERROR' && row.errorReason && (
            <span className="text-xs text-danger">{row.errorReason}</span>
          )}
        </span>
      ),
    },
    {
      key: 'durationSeconds',
      header: 'Length',
      render: (row) => (
        <span className="tabular-nums">
          {row.durationSeconds === null ? '—' : formatClock(row.durationSeconds)}
        </span>
      ),
    },
    {
      key: 'lessonCount',
      header: 'Used in',
      render: (row) => (row.lessonCount === 0 ? 'Not used' : pluralize(row.lessonCount, 'lesson')),
    },
    {
      key: 'createdAt',
      header: 'Added',
      hideOnMobile: true,
      render: (row) => formatDateTime(row.createdAt),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (row) => (
        <VideoActions
          video={row}
          checking={check.isPending && check.variables === row.id}
          onCheck={() => check.mutate(row.id)}
          openDialog={openDialog}
        />
      ),
    },
  ];

  const deleting = dialog?.kind === 'delete' ? dialog.video : null;
  const inUse = isApiError(remove.error, 'ILLEGAL_STATE')
    ? remove.error.details.filter((detail) => detail.path === 'lessons')
    : [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-ink">Videos</h1>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => openDialog({ kind: 'youtube' })}>
            <Link2 aria-hidden="true" className="size-4" />
            Add YouTube video
          </Button>
          <Button onClick={() => openDialog({ kind: 'upload' })}>
            <Upload aria-hidden="true" className="size-4" />
            Upload video
          </Button>
        </div>
      </div>
      <p className="max-w-3xl text-sm text-muted">
        Upload lesson videos here, then choose them in a lesson’s editor. {SIGNED_LINK_NOTE} YouTube
        videos are public to anyone with the link, so use uploads for paid lessons.
      </p>

      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 md:flex-row md:items-end">
        <SearchForm key={params.q} initial={params.q} onSearch={(q) => update({ q })} />
        <Field label="Status" className="md:w-48">
          {(field) => (
            <Select
              {...field}
              value={params.status ?? ''}
              onChange={(event) => update({ status: event.target.value })}
            >
              <option value="">All statuses</option>
              {VIDEO_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {VIDEO_STATUS_LABELS[status]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Source" className="md:w-44">
          {(field) => (
            <Select
              {...field}
              value={params.provider ?? ''}
              onChange={(event) => update({ provider: event.target.value })}
            >
              <option value="">All sources</option>
              {VIDEO_PROVIDERS.map((provider) => (
                <option key={provider} value={provider}>
                  {VIDEO_PROVIDER_LABELS[provider]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {videos.isError ? (
        <ErrorState
          title="We couldn't load the videos"
          message="Check your connection and try again."
          onRetry={() => void videos.refetch()}
        />
      ) : (
        <div
          className={cn('flex flex-col gap-6', videos.isPlaceholderData && 'opacity-60')}
          aria-busy={videos.isPlaceholderData || undefined}
        >
          <Table
            caption="Videos"
            columns={columns}
            rows={videos.data?.data ?? []}
            getRowKey={(row) => row.id}
            loading={videos.isPending}
            emptyTitle={
              pastLastPage
                ? 'This page is empty'
                : filtered
                  ? 'No videos match these filters'
                  : 'No videos yet'
            }
            emptyDescription={
              pastLastPage
                ? 'The videos are on earlier pages (some may have been deleted).'
                : filtered
                  ? 'Try a different search, status or source.'
                  : 'Upload your first lesson video, or add one from YouTube.'
            }
            emptyAction={
              pastLastPage && videos.data ? (
                <ButtonLink to={hrefForPage(videos.data.meta.totalPages)} variant="secondary">
                  Go to the last page
                </ButtonLink>
              ) : filtered ? (
                <ButtonLink to="/admin/videos" variant="secondary">
                  Clear filters
                </ButtonLink>
              ) : (
                <Button onClick={() => openDialog({ kind: 'upload' })}>
                  <Upload aria-hidden="true" className="size-4" />
                  Upload video
                </Button>
              )
            }
          />
          {videos.data && (
            <Pagination
              label="Video list pages"
              page={videos.data.meta.page}
              totalPages={videos.data.meta.totalPages}
              hrefForPage={hrefForPage}
            />
          )}
        </div>
      )}

      {dialog?.kind === 'upload' && <UploadVideoDialog onClose={closeDialog} />}
      {dialog?.kind === 'youtube' && <YoutubeVideoDialog onClose={closeDialog} />}
      {dialog?.kind === 'edit' && <EditVideoDialog video={dialog.video} onClose={closeDialog} />}
      {dialog?.kind === 'preview' && (
        <VideoPreviewDialog
          source={{ kind: 'video', id: dialog.video.id }}
          title={dialog.video.title}
          onClose={closeDialog}
        />
      )}
      {deleting && (
        <ConfirmDialog
          open
          title="Delete this video?"
          description={
            deleting.provider === 'YOUTUBE'
              ? `“${deleting.title}” will be removed from the library. The video stays on YouTube.`
              : `“${deleting.title}” will be removed from the library and deleted from Cloudflare Stream. This cannot be undone.`
          }
          confirmLabel="Delete video"
          destructive
          loading={remove.isPending}
          onConfirm={() => remove.mutate(deleting.id)}
          onClose={closeDialog}
        >
          {remove.isError && (
            <Alert variant="error">
              {errorMessage(remove.error)}
              {inUse.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {inUse.map((lesson, index) => (
                    <li key={`${index}:${lesson.message}`}>{lesson.message}</li>
                  ))}
                </ul>
              )}
            </Alert>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}

function SearchForm({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const [value, setValue] = useState(initial);
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch(value.trim());
  };
  return (
    <form role="search" onSubmit={onSubmit} className="flex flex-1 items-end gap-2">
      <Field label="Search by title" className="flex-1">
        {(field) => (
          <Input
            {...field}
            type="search"
            maxLength={100}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </Field>
      <Button type="submit" variant="secondary" aria-label="Search">
        <Search aria-hidden="true" className="size-5" />
      </Button>
    </form>
  );
}
