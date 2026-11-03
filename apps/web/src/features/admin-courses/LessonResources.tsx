import type { AdminLessonResource } from '@avp/shared';
import { RESOURCE_TITLE_MAX_LENGTH } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Trash2, Upload } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import { Spinner } from '../../components/ui/Spinner';
import { useToast } from '../../hooks/useToast';
import { formatBytes } from '../../lib/duration';
import { apiFieldErrors, errorMessage } from '../../lib/form-errors';
import { deleteLessonResource, fetchLessonResources, uploadLessonResource } from './api';
import { adminCourseKeys } from './query-keys';
import { checkResourceFile, RESOURCE_ACCEPT } from './resource-check';

function ResourceRow({
  resource,
  onDeleted,
}: {
  resource: AdminLessonResource;
  onDeleted: () => void;
}) {
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => deleteLessonResource(resource.id),
    onSuccess: () => {
      toast({ variant: 'success', title: 'File removed' });
      onDeleted();
    },
    onError: (error) =>
      toast({ variant: 'error', title: 'Could not remove it', description: errorMessage(error) }),
  });

  return (
    <li className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center">
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <FileText aria-hidden="true" className="size-4 shrink-0 text-muted" />
        <span className="min-w-0">
          <span className="block text-sm font-medium break-words text-ink">{resource.title}</span>
          <span className="block text-xs text-muted">
            {resource.filename} · {formatBytes(resource.sizeBytes)}
          </span>
        </span>
      </span>
      {confirming ? (
        <span
          role="group"
          aria-label={`Confirm removing “${resource.title}”`}
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-sm text-ink">Remove this file?</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setConfirming(false)}
            disabled={remove.isPending}
          >
            Keep
          </Button>
          <Button
            variant="danger"
            size="sm"
            loading={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Remove
          </Button>
        </span>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setConfirming(true)}
          aria-label={`Remove file “${resource.title}”`}
        >
          <Trash2 aria-hidden="true" className="size-4" />
          Remove
        </Button>
      )}
    </li>
  );
}

/**
 * Downloadable files of a lesson (PRD §4.12): list, upload (PDF or image) and remove. Changes
 * apply at once, separately from the lesson's Save button.
 */
export function LessonResources({ lessonId }: { lessonId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const headingId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [checkError, setCheckError] = useState<string | null>(null);

  const resources = useQuery({
    queryKey: adminCourseKeys.lessonResources(lessonId),
    queryFn: () => fetchLessonResources(lessonId),
    staleTime: 0,
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: adminCourseKeys.lessonResources(lessonId) });

  const upload = useMutation({
    mutationFn: (input: { file: File; title: string }) =>
      uploadLessonResource(lessonId, input.file, input.title.trim() || undefined),
    onSuccess: async (created) => {
      setFile(null);
      setTitle('');
      if (inputRef.current) inputRef.current.value = '';
      toast({ variant: 'success', title: 'File added', description: created.title });
      await refresh();
    },
  });

  const fieldErrors = apiFieldErrors(upload.error);
  const uploadError =
    checkError ??
    fieldErrors.file ??
    (upload.error && !fieldErrors.title ? errorMessage(upload.error) : undefined);

  const choose = (chosen: File | null) => {
    upload.reset();
    setFile(chosen);
    setCheckError(chosen ? checkResourceFile(chosen) : null);
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 border-t border-border pt-4"
    >
      <div>
        <h3 id={headingId} className="font-semibold text-ink">
          Resources
        </h3>
        <p className="text-sm text-muted">
          Files students can download with this lesson (PDF, PNG, JPEG or WebP). Added and removed
          straight away.
        </p>
      </div>

      {resources.isPending ? (
        <Spinner size="sm" label="Loading files" />
      ) : resources.isError ? (
        <Alert variant="error">
          We couldn't load the files.{' '}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => void resources.refetch()}
          >
            Try again
          </button>
        </Alert>
      ) : resources.data.length === 0 ? (
        <p className="text-sm text-muted">No files yet.</p>
      ) : (
        <ul
          aria-label="Lesson files"
          className="flex flex-col divide-y divide-border rounded-lg border border-border"
        >
          {resources.data.map((resource) => (
            <ResourceRow key={resource.id} resource={resource} onDeleted={() => void refresh()} />
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-3">
        <Field label="File" error={uploadError ?? undefined}>
          {(field) => (
            <input
              {...field}
              ref={inputRef}
              type="file"
              accept={RESOURCE_ACCEPT}
              onChange={(event) => choose(event.target.files?.[0] ?? null)}
              className="block w-full text-sm text-ink file:mr-3 file:h-11 file:rounded-lg file:border file:border-border file:bg-surface file:px-3 file:font-semibold"
            />
          )}
        </Field>
        <Field
          label="File title"
          hint="Optional. The file name is used when left empty."
          error={fieldErrors.title}
        >
          {(field) => (
            <Input
              {...field}
              value={title}
              maxLength={RESOURCE_TITLE_MAX_LENGTH}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
        </Field>
        <div>
          <Button
            variant="secondary"
            loading={upload.isPending}
            disabled={!file || checkError !== null}
            onClick={() => {
              if (file && !checkError) upload.mutate({ file, title });
            }}
          >
            <Upload aria-hidden="true" className="size-4" />
            Upload file
          </Button>
        </div>
      </div>
    </section>
  );
}
