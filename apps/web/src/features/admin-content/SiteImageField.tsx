import { useMutation } from '@tanstack/react-query';
import { ImageUp, Trash2 } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { errorMessage } from '../../lib/form-errors';
import { checkThumbnailFile, THUMBNAIL_ACCEPT } from '../admin-courses/thumbnail-check';
import { uploadSiteImage } from './api';

interface SiteImageFieldProps {
  label: string;
  hint?: string;
  /** Preview of the current image (null when none). */
  previewUrl: string | null;
  /** Called with the uploaded image's key and URL, or nulls when removed. */
  onChange: (key: string | null, url: string | null) => void;
  error?: string;
  /** Round preview (testimonial photos). */
  round?: boolean;
}

/**
 * Uploads a site image as soon as it is chosen (POST /admin/media) and hands back its key; the
 * key is saved with the rest of the form. Unused uploads are harmless (only keys are stored).
 */
export function SiteImageField({
  label,
  hint = 'PNG, JPEG or WebP up to 5 MB.',
  previewUrl,
  onChange,
  error,
  round = false,
}: SiteImageFieldProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: uploadSiteImage,
    onSuccess: (media) => onChange(media.key, media.url),
  });

  const onChoose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    upload.reset();
    if (!file) return;
    const problem = checkThumbnailFile(file);
    setCheckError(problem);
    if (!problem) upload.mutate(file);
  };

  const shownError = checkError ?? (upload.isError ? errorMessage(upload.error) : error);

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium text-ink">{label}</legend>
      <p className="text-sm text-muted">{hint}</p>
      {previewUrl && (
        <img
          src={previewUrl}
          alt=""
          className={
            round
              ? 'size-20 rounded-full border border-border object-cover'
              : 'aspect-video w-full max-w-xs rounded-lg border border-border object-cover'
          }
        />
      )}
      {shownError && <Alert variant="error">{shownError}</Alert>}
      <div className="flex flex-wrap gap-2">
        <label
          htmlFor={inputId}
          className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-ink focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary hover:bg-background"
        >
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={THUMBNAIL_ACCEPT}
            className="sr-only"
            disabled={upload.isPending}
            onChange={onChoose}
          />
          <ImageUp aria-hidden="true" className="size-4" />
          {upload.isPending ? 'Uploading…' : previewUrl ? 'Replace image' : 'Upload image'}
        </label>
        {previewUrl && !upload.isPending && (
          <Button variant="ghost" onClick={() => onChange(null, null)}>
            <Trash2 aria-hidden="true" className="size-4" />
            Remove image
          </Button>
        )}
      </div>
    </fieldset>
  );
}
