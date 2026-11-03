import type { AdminVideo, VideoUploadResponse } from '@avp/shared';
import {
  createVideoUploadRequestSchema,
  VIDEO_TITLE_MAX_LENGTH,
  VIDEO_UPLOAD_CHUNK_BYTES,
  VIDEO_UPLOAD_MAX_BYTES,
} from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileVideo } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type SubmitEvent } from 'react';
import { Upload, type DetailedError } from 'tus-js-client';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field, Input } from '../../components/ui/Input';
import { useToast } from '../../hooks/useToast';
import { useUnsavedChangesGuard, type GuardMessages } from '../../hooks/useUnsavedChangesGuard';
import { formatDateTime } from '../../lib/dates';
import { formatBytes } from '../../lib/duration';
import {
  apiFieldErrors,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';
import { createVideoUpload, deleteVideo, refreshVideo } from './api';
import { invalidateVideoLists } from './hooks';

/** Files this big may take longer than the upload link lasts on a slow connection. */
const LARGE_FILE_BYTES = 2 * 1024 ** 3;
/** Waits between tus retries of a failed chunk (then the admin is asked). */
const RETRY_DELAYS_MS = [0, 3_000, 10_000, 30_000];

const LEAVE_WHILE_UPLOADING: GuardMessages = {
  title: 'Stop the upload?',
  description:
    'The video is still uploading. If you leave this page, the upload stops and the video will not be added.',
  confirmLabel: 'Leave and stop upload',
};

type Phase =
  | { kind: 'choose' }
  | { kind: 'uploading'; reservation: VideoUploadResponse; sent: number; total: number }
  | { kind: 'failed'; reservation: VideoUploadResponse; message: string }
  | { kind: 'done'; video: AdminVideo; mock: boolean };

/** "My lesson.final.mp4" → "My lesson.final". */
function titleFromFileName(name: string): string {
  return name.replace(/\.[^./\\]+$/, '').slice(0, VIDEO_TITLE_MAX_LENGTH);
}

/** tus errors are technical (and quote the upload URL): say what happened in plain words. */
function uploadFailureMessage(error: Error): string {
  const status =
    'originalResponse' in error
      ? (error as DetailedError).originalResponse?.getStatus()
      : undefined;
  if (status === 404 || status === 410) {
    return 'The upload link has expired. Cancel this upload and start again.';
  }
  return 'The connection to Cloudflare was interrupted. Try again to continue from where it stopped.';
}

function checkFile(file: File): string | null {
  if (file.size === 0) return 'This file is empty.';
  if (file.size > VIDEO_UPLOAD_MAX_BYTES) {
    return `This file is ${formatBytes(file.size)}. Videos can be at most 30 GB.`;
  }
  return null;
}

/**
 * Uploads a video file. The server reserves a one-time upload link and the browser sends the
 * file to it directly in chunks (tus, resumable), so large files never pass through our server.
 * In development the server hands out a "mock" link instead and nothing is sent.
 */
export function UploadVideoDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [titleEdited, setTitleEdited] = useState(false);
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const [phase, setPhase] = useState<Phase>({ kind: 'choose' });
  const [confirmStop, setConfirmStop] = useState(false);
  const uploadRef = useRef<Upload | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);

  const uploading = phase.kind === 'uploading';
  const leaveGuard = useUnsavedChangesGuard(uploading, LEAVE_WHILE_UPLOADING);

  // Leaving the page (after the guard) or closing the dialog stops the transfer.
  useEffect(
    () => () => {
      void uploadRef.current?.abort();
    },
    [],
  );

  // The form's buttons disappear once the upload starts or ends: keep focus inside the dialog.
  useEffect(() => {
    if (phase.kind !== 'choose') statusRef.current?.focus();
  }, [phase.kind]);

  /** Pulls the new status from the provider, then shows the finished state. */
  const finish = async (reservation: VideoUploadResponse) => {
    const mock = reservation.protocol === 'mock';
    let video = reservation.video;
    try {
      video = await refreshVideo(reservation.video.id);
    } catch {
      // The webhook (or "Check status" in the library) updates it later.
    }
    await invalidateVideoLists(queryClient);
    setPhase({ kind: 'done', video, mock });
    toast({ variant: 'success', title: mock ? 'Video added' : 'Video uploaded' });
  };

  const send = (reservation: VideoUploadResponse, chosen: File) => {
    setPhase({ kind: 'uploading', reservation, sent: 0, total: chosen.size });
    const upload = new Upload(chosen, {
      // An upload Cloudflare has already created for us: no `endpoint`, just resume this URL.
      uploadUrl: reservation.uploadUrl,
      uploadSize: chosen.size,
      chunkSize: VIDEO_UPLOAD_CHUNK_BYTES,
      retryDelays: RETRY_DELAYS_MS,
      // The link is single-use, so there is nothing worth remembering between visits.
      storeFingerprintForResuming: false,
      onProgress: (sent, total) =>
        setPhase((current) =>
          current.kind === 'uploading' ? { ...current, sent, total } : current,
        ),
      onError: (error) => {
        uploadRef.current = null;
        setPhase({ kind: 'failed', reservation, message: uploadFailureMessage(error) });
      },
      onSuccess: () => {
        uploadRef.current = null;
        void finish(reservation);
      },
    });
    uploadRef.current = upload;
    upload.start();
  };

  const reserve = useMutation({
    mutationFn: createVideoUpload,
    onSuccess: async (reservation) => {
      // The video now waits in the library, whatever happens to the upload.
      void invalidateVideoLists(queryClient);
      if (reservation.protocol === 'mock' || !file) {
        await finish(reservation);
      } else {
        send(reservation, file);
      }
    },
  });

  const errors = { ...apiFieldErrors(reserve.error), ...clientErrors };
  const formError = formLevelError(reserve.error, ['title', 'uploadLengthBytes']);

  const onChoose = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0] ?? null;
    reserve.reset();
    const problem = chosen ? checkFile(chosen) : null;
    setClientErrors(problem ? { uploadLengthBytes: problem } : {});
    if (!chosen || problem) {
      setFile(null);
      event.target.value = '';
      return;
    }
    setFile(chosen);
    if (!titleEdited) setTitle(titleFromFileName(chosen.name));
  };

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!file) {
      setClientErrors({ uploadLengthBytes: 'Choose a video file' });
      return;
    }
    const parsed = createVideoUploadRequestSchema.safeParse({
      title,
      uploadLengthBytes: file.size,
    });
    if (!parsed.success) {
      setClientErrors(zodFieldErrors(parsed.error));
      return;
    }
    setClientErrors({});
    reserve.mutate({ title: parsed.data.title, uploadLengthBytes: parsed.data.uploadLengthBytes });
  };

  const retry = () => {
    if (phase.kind !== 'failed' || !file) return;
    // tus asks the link how much already arrived and continues from there.
    send(phase.reservation, file);
  };

  /** Stops sending and removes the half-uploaded video from the library. */
  const stop = async () => {
    const reservation =
      phase.kind === 'uploading' || phase.kind === 'failed' ? phase.reservation : null;
    const upload = uploadRef.current;
    uploadRef.current = null;
    setConfirmStop(false);
    onClose();
    await upload?.abort();
    if (reservation) {
      try {
        await deleteVideo(reservation.video.id);
      } catch {
        // Left as "Waiting for upload"; it can be deleted from the library.
      }
      await invalidateVideoLists(queryClient);
      toast({ variant: 'success', title: 'Upload cancelled' });
    }
  };

  // Escape, the close button and the backdrop ask first while bytes are being sent.
  const requestClose = () => {
    if (uploading) setConfirmStop(true);
    else if (phase.kind === 'failed') void stop();
    else onClose();
  };

  const percent =
    phase.kind === 'uploading' && phase.total > 0
      ? Math.floor((phase.sent / phase.total) * 100)
      : 0;

  return (
    <>
      <Dialog
        open
        title="Upload a video"
        description="The file goes straight to Cloudflare Stream, which prepares it for playback on any device."
        onClose={requestClose}
      >
        {phase.kind === 'choose' && (
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            {formError && <Alert variant="error">{formError}</Alert>}
            <Field
              label="Video file"
              required
              error={errors.uploadLengthBytes}
              hint="MP4, MOV, MKV, WebM and most other video formats, up to 30 GB."
            >
              {(field) => (
                <input
                  {...field}
                  type="file"
                  accept="video/*"
                  onChange={onChoose}
                  className="block w-full text-sm text-ink file:mr-3 file:h-11 file:cursor-pointer file:rounded-lg file:border file:border-border file:bg-surface file:px-4 file:font-semibold file:text-ink"
                />
              )}
            </Field>
            {file && (
              <p className="flex items-center gap-2 text-sm text-muted">
                <FileVideo aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 break-all">
                  {file.name} · {formatBytes(file.size)}
                </span>
              </p>
            )}
            <Field label="Title" required error={errors.title}>
              {(field) => (
                <Input
                  {...field}
                  value={title}
                  maxLength={VIDEO_TITLE_MAX_LENGTH}
                  onChange={(event) => {
                    setTitle(event.target.value);
                    setTitleEdited(true);
                  }}
                />
              )}
            </Field>
            {file && file.size >= LARGE_FILE_BYTES && (
              <Alert variant="info">
                Large files take a while. The upload link works for a limited time (usually 30
                minutes from the start), so use a fast, steady connection and keep this window open.
              </Alert>
            )}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={reserve.isPending}>
                Start upload
              </Button>
            </div>
          </form>
        )}

        {(phase.kind === 'uploading' || phase.kind === 'failed') && (
          <div className="flex flex-col gap-4">
            <p
              ref={statusRef}
              tabIndex={-1}
              className="text-sm font-medium break-words text-ink outline-none"
            >
              {phase.kind === 'uploading' ? 'Uploading' : 'Upload stopped'}:{' '}
              {phase.reservation.video.title}
            </p>
            {phase.kind === 'uploading' ? (
              <>
                <div
                  role="progressbar"
                  aria-label="Upload progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  aria-valuetext={`${percent}% (${formatBytes(phase.sent)} of ${formatBytes(phase.total)})`}
                  className="h-3 w-full overflow-hidden rounded-full bg-background"
                >
                  <div
                    className="h-full rounded-full bg-primary transition-[width]"
                    style={{ width: `${percent}%` }}
                  />
                </div>
                <p className="text-sm text-muted tabular-nums">
                  {percent}% · {formatBytes(phase.sent)} of {formatBytes(phase.total)}
                </p>
                <p className="text-sm text-muted">
                  Keep this window open until the upload finishes. The upload link works until{' '}
                  {formatDateTime(phase.reservation.expiresAt)}.
                </p>
              </>
            ) : (
              <Alert variant="error" title="The upload stopped">
                {phase.message}
              </Alert>
            )}
            {confirmStop ? (
              <div
                role="group"
                aria-label="Stop the upload?"
                className="flex flex-col gap-3 rounded-lg border border-border p-3"
              >
                <p className="text-sm text-ink">
                  Stop the upload? The partly uploaded video is removed from the library.
                </p>
                <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                  <Button variant="secondary" onClick={() => setConfirmStop(false)}>
                    Keep uploading
                  </Button>
                  <Button variant="danger" onClick={() => void stop()}>
                    Stop upload
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <Button
                  variant="secondary"
                  onClick={() => (uploading ? setConfirmStop(true) : void stop())}
                >
                  Cancel upload
                </Button>
                {phase.kind === 'failed' && <Button onClick={retry}>Try again</Button>}
              </div>
            )}
          </div>
        )}

        {phase.kind === 'done' && (
          <div className="flex flex-col gap-4">
            <p
              ref={statusRef}
              tabIndex={-1}
              className="text-sm font-medium break-words text-ink outline-none"
            >
              Added to the library: {phase.video.title}
            </p>
            {phase.mock ? (
              <Alert variant="info" title="Development mode">
                Development mode: no file is uploaded; the video is marked ready.
              </Alert>
            ) : (
              <Alert variant="success" title="Upload complete">
                {phase.video.status === 'READY'
                  ? 'The video is ready to use.'
                  : 'Cloudflare is now processing the video. It usually takes a few minutes; the library updates by itself.'}
              </Alert>
            )}
            <div className="flex justify-end">
              <Button onClick={onClose}>Done</Button>
            </div>
          </div>
        )}
      </Dialog>
      {leaveGuard}
    </>
  );
}
