import type { AdminCourseDetail } from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImageUp, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { useToast } from '../../hooks/useToast';
import { errorMessage } from '../../lib/form-errors';
import { CourseThumbnail } from '../courses/CourseThumbnail';
import { removeThumbnail, uploadThumbnail } from './api';
import { storeCourse } from './hooks';
import { checkThumbnailFile, THUMBNAIL_ACCEPT } from './thumbnail-check';

interface Selection {
  file: File;
  /** A local preview, where the browser supports object URLs. */
  previewUrl: string | null;
}

function revoke(selection: Selection | null): void {
  if (selection?.previewUrl) URL.revokeObjectURL(selection.previewUrl);
}

export function ThumbnailUploader({ course }: { course: AdminCourseDetail }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const file = selection?.file ?? null;
  const previewUrl = selection?.previewUrl ?? null;

  // Free the last preview when leaving the page.
  const selectionRef = useRef(selection);
  useEffect(() => {
    selectionRef.current = selection;
  });
  useEffect(() => () => revoke(selectionRef.current), []);

  // Upload and Cancel replace the file chooser while a file is selected; once they disappear,
  // focus goes back to the chooser instead of falling to the top of the page.
  const refocusChooser = useRef(false);
  useEffect(() => {
    if (selection === null && refocusChooser.current) {
      refocusChooser.current = false;
      inputRef.current?.focus();
    }
  }, [selection]);

  const clearSelection = () => {
    revoke(selection);
    if (selection) refocusChooser.current = true;
    setSelection(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const upload = useMutation({
    mutationFn: (chosen: File) => uploadThumbnail(course.id, chosen),
    onSuccess: (updated) => {
      storeCourse(queryClient, updated);
      clearSelection();
      toast({ variant: 'success', title: 'Thumbnail updated' });
    },
  });

  const remove = useMutation({
    mutationFn: () => removeThumbnail(course.id),
    onSuccess: (updated) => {
      storeCourse(queryClient, updated);
      setConfirmRemove(false);
      toast({ variant: 'success', title: 'Thumbnail removed' });
    },
    onError: (error) =>
      toast({
        variant: 'error',
        title: 'Could not remove the thumbnail',
        description: errorMessage(error),
      }),
  });

  const onChoose = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0] ?? null;
    upload.reset();
    const problem = chosen ? checkThumbnailFile(chosen) : null;
    setCheckError(problem);
    if (!chosen || problem) {
      clearSelection();
      return;
    }
    revoke(selection);
    setSelection({
      file: chosen,
      previewUrl: typeof URL.createObjectURL === 'function' ? URL.createObjectURL(chosen) : null,
    });
  };

  const busy = upload.isPending || remove.isPending;
  const error = checkError ?? (upload.isError ? errorMessage(upload.error) : null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Thumbnail</CardTitle>
        <CardDescription>
          PNG, JPEG or WebP up to 5 MB. A 16:9 image of at least 1280 px wide looks sharpest.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="overflow-hidden rounded-lg border border-border sm:max-w-sm">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt="Preview of the chosen thumbnail"
              width={640}
              height={360}
              className="aspect-video w-full object-cover"
            />
          ) : (
            <CourseThumbnail
              url={course.thumbnailUrl}
              srcSet={course.thumbnailSrcSet}
              sizes="384px"
              eager
            />
          )}
        </div>
        {error && <Alert variant="error">{error}</Alert>}
        {file && (
          <p className="text-sm text-ink" role="status">
            Ready to upload: <span className="font-medium break-all">{file.name}</span>
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          {file ? (
            <>
              <Button loading={upload.isPending} onClick={() => upload.mutate(file)}>
                <ImageUp aria-hidden="true" className="size-4" />
                Upload thumbnail
              </Button>
              <Button variant="secondary" disabled={busy} onClick={clearSelection}>
                Cancel
              </Button>
            </>
          ) : (
            <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-ink focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary hover:bg-background">
              <input
                ref={inputRef}
                type="file"
                accept={THUMBNAIL_ACCEPT}
                className="sr-only"
                onChange={onChoose}
                disabled={busy}
              />
              <ImageUp aria-hidden="true" className="size-4" />
              {course.thumbnailUrl ? 'Choose a new image' : 'Choose an image'}
            </label>
          )}
          {course.thumbnailUrl && !file && (
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmRemove(true)}>
              <Trash2 aria-hidden="true" className="size-4" />
              Remove
            </Button>
          )}
        </div>
      </CardContent>
      <ConfirmDialog
        open={confirmRemove}
        title="Remove the thumbnail?"
        description="The course will show a plain placeholder image until you upload a new one."
        confirmLabel="Remove thumbnail"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
        onClose={() => setConfirmRemove(false)}
      />
    </Card>
  );
}
