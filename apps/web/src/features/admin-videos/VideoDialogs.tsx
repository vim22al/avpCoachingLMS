import type { AdminVideo, UpdateVideoRequest } from '@avp/shared';
import {
  createYoutubeVideoRequestSchema,
  parseYoutubeVideoId,
  updateVideoRequestSchema,
  VIDEO_TITLE_MAX_LENGTH,
} from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field, Input } from '../../components/ui/Input';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { formatClock, parseClock } from '../../lib/duration';
import {
  apiFieldErrors,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';
import { createYoutubeVideo, updateVideo } from './api';
import { invalidateVideoLists } from './hooks';

export const YOUTUBE_WARNING =
  'YouTube videos are not private: anyone who has the link can watch them, and students can pass it on. Upload paid lessons to Cloudflare instead.';

const LENGTH_HINT = 'Optional. Minutes, or minutes:seconds such as 12:30. Used for lesson lengths.';
const LENGTH_ERROR = 'Enter minutes, or minutes:seconds such as 12:30';
const BAD_LINK = 'Paste a youtube.com or youtu.be video link, or its 11-character id';

/** Reads the optional length field: undefined when it can't be read. */
function lengthSeconds(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  return parseClock(text) ?? undefined;
}

/** Server errors about the link (a bad id, or a video already in the library) go on its field. */
function youtubeErrors(error: unknown, clientErrors: FieldErrors): FieldErrors {
  const errors = { ...apiFieldErrors(error), ...clientErrors };
  if (isApiError(error, 'INVALID_YOUTUBE_ID', 'CONFLICT') && !clientErrors.urlOrId) {
    errors.urlOrId =
      error.details.find((detail) => detail.path === 'urlOrId')?.message ?? error.message;
  }
  return errors;
}

function DialogButtons({
  busy,
  submitLabel,
  onClose,
}: {
  busy: boolean;
  submitLabel: string;
  onClose: () => void;
}) {
  return (
    <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
      <Button variant="secondary" onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" loading={busy}>
        {submitLabel}
      </Button>
    </div>
  );
}

/** Adds a YouTube video to the library. The link is checked as it is typed. */
export function YoutubeVideoDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [link, setLink] = useState('');
  const [length, setLength] = useState('');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});

  const create = useMutation({
    mutationFn: createYoutubeVideo,
    onSuccess: async (video) => {
      toast({ variant: 'success', title: 'YouTube video added', description: video.title });
      onClose();
      await invalidateVideoLists(queryClient);
    },
  });

  // Instant feedback on the link; the server checks it again.
  const videoId = link.trim() === '' ? null : parseYoutubeVideoId(link);
  const linkError = link.trim() !== '' && videoId === null ? BAD_LINK : undefined;
  const errors = youtubeErrors(create.error, clientErrors);
  if (linkError) errors.urlOrId = linkError;
  const formError = isApiError(create.error, 'INVALID_YOUTUBE_ID', 'CONFLICT')
    ? null
    : formLevelError(create.error, ['title', 'urlOrId', 'durationSeconds']);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const durationSeconds = lengthSeconds(length);
    const problems: FieldErrors = {};
    if (link.trim() !== '' && videoId === null) problems.urlOrId = BAD_LINK;
    if (durationSeconds === undefined) problems.durationSeconds = LENGTH_ERROR;
    const parsed = createYoutubeVideoRequestSchema.safeParse({
      title,
      urlOrId: link,
      ...(typeof durationSeconds === 'number' ? { durationSeconds } : {}),
    });
    if (!parsed.success || Object.keys(problems).length > 0) {
      setClientErrors({ ...(parsed.success ? {} : zodFieldErrors(parsed.error)), ...problems });
      return;
    }
    setClientErrors({});
    create.reset();
    create.mutate(parsed.data);
  };

  return (
    <Dialog
      open
      title="Add a YouTube video"
      description="Link a video that is already on YouTube. It plays in YouTube’s own player."
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Alert variant="warning" title="Anyone with the link can watch">
          {YOUTUBE_WARNING}
        </Alert>
        {formError && <Alert variant="error">{formError}</Alert>}
        <Field label="Title" required error={errors.title}>
          {(field) => (
            <Input
              {...field}
              value={title}
              maxLength={VIDEO_TITLE_MAX_LENGTH}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="YouTube link or video id"
          required
          error={errors.urlOrId}
          hint={videoId ? `Video id: ${videoId}` : 'e.g. https://www.youtube.com/watch?v=…'}
        >
          {(field) => (
            <Input
              {...field}
              type="url"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              value={link}
              maxLength={500}
              onChange={(event) => {
                setLink(event.target.value);
                setClientErrors(({ urlOrId: _stale, ...rest }) => rest);
                if (create.isError) create.reset();
              }}
            />
          )}
        </Field>
        <Field label="Length" error={errors.durationSeconds} hint={LENGTH_HINT}>
          {(field) => (
            <Input
              {...field}
              inputMode="numeric"
              className="sm:w-40"
              value={length}
              maxLength={8}
              onChange={(event) => setLength(event.target.value)}
            />
          )}
        </Field>
        <DialogButtons busy={create.isPending} submitLabel="Add video" onClose={onClose} />
      </form>
    </Dialog>
  );
}

/** Renames a video; for YouTube videos also sets its length (Cloudflare reports its own). */
export function EditVideoDialog({ video, onClose }: { video: AdminVideo; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const isYoutube = video.provider === 'YOUTUBE';
  const [title, setTitle] = useState(video.title);
  const [length, setLength] = useState(
    video.durationSeconds === null ? '' : formatClock(video.durationSeconds),
  );
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});

  const save = useMutation({
    mutationFn: (changes: UpdateVideoRequest) => updateVideo(video.id, changes),
    onSuccess: async () => {
      toast({ variant: 'success', title: 'Video saved' });
      onClose();
      await invalidateVideoLists(queryClient);
    },
  });

  const errors = { ...apiFieldErrors(save.error), ...clientErrors };
  const formError = formLevelError(
    save.error,
    isYoutube ? ['title', 'durationSeconds'] : ['title'],
  );

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const changes: UpdateVideoRequest = {};
    if (title.trim() !== video.title) changes.title = title;
    if (isYoutube) {
      const durationSeconds = lengthSeconds(length);
      if (durationSeconds === undefined) {
        setClientErrors({ durationSeconds: LENGTH_ERROR });
        return;
      }
      if (durationSeconds !== video.durationSeconds) changes.durationSeconds = durationSeconds;
    }
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    const parsed = updateVideoRequestSchema.safeParse(changes);
    if (!parsed.success) {
      setClientErrors(zodFieldErrors(parsed.error));
      return;
    }
    setClientErrors({});
    save.mutate(parsed.data);
  };

  return (
    <Dialog open title={isYoutube ? 'Edit video' : 'Rename video'} onClose={onClose}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Field label="Title" required error={errors.title}>
          {(field) => (
            <Input
              {...field}
              value={title}
              maxLength={VIDEO_TITLE_MAX_LENGTH}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
        </Field>
        {isYoutube && (
          <Field label="Length" error={errors.durationSeconds} hint={LENGTH_HINT}>
            {(field) => (
              <Input
                {...field}
                inputMode="numeric"
                className="sm:w-40"
                value={length}
                maxLength={8}
                onChange={(event) => setLength(event.target.value)}
              />
            )}
          </Field>
        )}
        <DialogButtons busy={save.isPending} submitLabel="Save video" onClose={onClose} />
      </form>
    </Dialog>
  );
}
