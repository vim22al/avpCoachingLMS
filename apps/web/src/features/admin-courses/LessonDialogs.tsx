import type {
  AdminLesson,
  AdminLessonVideo,
  AdminSection,
  LessonType,
  UpdateLessonRequest,
} from '@avp/shared';
import { LESSON_TITLE_MAX_LENGTH, LESSON_TYPES, updateLessonRequestSchema } from '@avp/shared';
import { ListChecks } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field, Input, Select } from '../../components/ui/Input';
import { apiFieldErrors, formLevelError, zodFieldErrors } from '../../lib/form-errors';
import { VideoPicker } from '../admin-videos/VideoPicker';
import { LessonResources } from './LessonResources';
import { RichTextEditor } from './RichTextEditor';

export const LESSON_TYPE_LABELS: Record<LessonType, string> = {
  VIDEO: 'Video',
  TEXT: 'Text',
};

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

interface TitleDialogProps {
  title: string;
  label: string;
  initial: string;
  maxLength: number;
  submitLabel: string;
  busy: boolean;
  error: unknown;
  onSubmit: (title: string) => void;
  onClose: () => void;
}

/** One title field: used to rename a section. */
export function TitleDialog({
  title,
  label,
  initial,
  maxLength,
  submitLabel,
  busy,
  error,
  onSubmit,
  onClose,
}: TitleDialogProps) {
  const [value, setValue] = useState(initial);
  const [clientError, setClientError] = useState<string | undefined>();
  const fieldError = clientError ?? apiFieldErrors(error).title;
  const formError = formLevelError(error, ['title']);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (value.trim() === '') {
      setClientError(`${label} is required`);
      return;
    }
    setClientError(undefined);
    onSubmit(value.trim());
  };

  return (
    <Dialog open title={title} onClose={onClose}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Field label={label} required error={fieldError}>
          {(field) => (
            <Input
              {...field}
              value={value}
              maxLength={maxLength}
              onChange={(event) => setValue(event.target.value)}
            />
          )}
        </Field>
        <DialogButtons busy={busy} submitLabel={submitLabel} onClose={onClose} />
      </form>
    </Dialog>
  );
}

interface EditLessonDialogProps {
  lesson: AdminLesson;
  busy: boolean;
  error: unknown;
  onSubmit: (changes: UpdateLessonRequest) => void;
  onClose: () => void;
  /** Opens the quiz editor (only while the `quizzes` feature is on). */
  onOpenQuiz?: () => void;
}

const EDIT_FIELDS = [
  'title',
  'type',
  'descriptionHtml',
  'isPreview',
  'isPublished',
  'videoAssetId',
];

/** Edits a lesson's text, flags and video. Only changed fields are sent. */
export function EditLessonDialog({
  lesson,
  busy,
  error,
  onSubmit,
  onClose,
  onOpenQuiz,
}: EditLessonDialogProps) {
  const [title, setTitle] = useState(lesson.title);
  const [type, setType] = useState<LessonType>(lesson.type);
  const [descriptionHtml, setDescriptionHtml] = useState(lesson.descriptionHtml ?? '');
  const [isPreview, setIsPreview] = useState(lesson.isPreview);
  const [isPublished, setIsPublished] = useState(lesson.isPublished);
  const [video, setVideo] = useState<AdminLessonVideo | null>(lesson.video);
  const [clientErrors, setClientErrors] = useState<Record<string, string | undefined>>({});
  const errors = { ...apiFieldErrors(error), ...clientErrors };
  const formError = formLevelError(error, EDIT_FIELDS);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const changes: UpdateLessonRequest = {};
    if (title.trim() !== lesson.title) changes.title = title;
    if (type !== lesson.type) changes.type = type;
    if (descriptionHtml !== (lesson.descriptionHtml ?? '')) {
      changes.descriptionHtml = descriptionHtml.trim() === '' ? null : descriptionHtml;
    }
    if (isPreview !== lesson.isPreview) changes.isPreview = isPreview;
    if (isPublished !== lesson.isPublished) changes.isPublished = isPublished;
    // A text lesson loses its video on the server; only a video lesson sends its choice.
    if (type === 'VIDEO' && (video?.id ?? null) !== (lesson.video?.id ?? null)) {
      changes.videoAssetId = video?.id ?? null;
    }
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    const parsed = updateLessonRequestSchema.safeParse(changes);
    if (!parsed.success) {
      setClientErrors(zodFieldErrors(parsed.error));
      return;
    }
    setClientErrors({});
    onSubmit(parsed.data);
  };

  return (
    <Dialog open title="Edit lesson" onClose={onClose}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Field label="Title" required error={errors.title}>
          {(field) => (
            <Input
              {...field}
              value={title}
              maxLength={LESSON_TITLE_MAX_LENGTH}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Type"
          error={errors.type}
          hint={
            type === 'TEXT'
              ? lesson.video
                ? 'Saving as a text lesson detaches its video.'
                : undefined
              : 'Students watch the video chosen below.'
          }
        >
          {(field) => (
            <Select
              {...field}
              value={type}
              onChange={(event) => setType(event.target.value as LessonType)}
            >
              {LESSON_TYPES.map((value) => (
                <option key={value} value={value}>
                  {LESSON_TYPE_LABELS[value]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {type === 'VIDEO' && (
          <VideoPicker value={video} onChange={setVideo} error={errors.videoAssetId} />
        )}
        <Field
          label={type === 'TEXT' ? 'Lesson text' : 'Description'}
          error={errors.descriptionHtml}
          hint="Basic formatting only; anything else is removed when you save."
        >
          {(field) => (
            <RichTextEditor
              {...field}
              rows={6}
              value={descriptionHtml}
              savedHtml={lesson.descriptionHtml ?? ''}
              onChange={setDescriptionHtml}
            />
          )}
        </Field>
        <label className="flex min-h-11 items-start gap-3 text-sm text-ink">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={isPublished}
            onChange={(event) => setIsPublished(event.target.checked)}
          />
          <span>
            <span className="font-medium">Published</span>
            <span className="block text-muted">Visible to students once the course is live.</span>
          </span>
        </label>
        <label className="flex min-h-11 items-start gap-3 text-sm text-ink">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={isPreview}
            onChange={(event) => setIsPreview(event.target.checked)}
          />
          <span>
            <span className="font-medium">Free preview</span>
            <span className="block text-muted">Anyone can watch it before buying.</span>
          </span>
        </label>
        <DialogButtons busy={busy} submitLabel="Save lesson" onClose={onClose} />
      </form>
      {/* Outside the form: Enter in its fields must not save the lesson. */}
      <LessonResources lessonId={lesson.id} />
      {onOpenQuiz && (
        <section
          aria-labelledby="lesson-quiz-heading"
          className="flex flex-col gap-2 border-t border-border pt-4"
        >
          <h3 id="lesson-quiz-heading" className="text-base font-semibold text-ink">
            Quiz
          </h3>
          <p className="text-sm text-muted">
            A multiple-choice quiz under this lesson; passing it marks the lesson complete. Save
            your lesson changes first: opening the quiz editor closes this dialog.
          </p>
          <div>
            <Button variant="secondary" onClick={onOpenQuiz}>
              <ListChecks aria-hidden="true" className="size-4" />
              Add or edit quiz
            </Button>
          </div>
        </section>
      )}
    </Dialog>
  );
}

interface MoveLessonDialogProps {
  lesson: AdminLesson;
  sections: AdminSection[];
  busy: boolean;
  onSubmit: (targetSectionId: string, position: number | undefined) => void;
  onClose: () => void;
}

/** Moves a lesson to another section of the same course, at its start or end. */
export function MoveLessonDialog({
  lesson,
  sections,
  busy,
  onSubmit,
  onClose,
}: MoveLessonDialogProps) {
  const targets = sections.filter((section) => section.id !== lesson.sectionId);
  const [targetSectionId, setTargetSectionId] = useState(targets[0]?.id ?? '');
  const [place, setPlace] = useState<'end' | 'start'>('end');

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!targetSectionId) return;
    onSubmit(targetSectionId, place === 'start' ? 0 : undefined);
  };

  return (
    <Dialog
      open
      title="Move lesson"
      description={`Move “${lesson.title}” to another section of this course.`}
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Section">
          {(field) => (
            <Select
              {...field}
              value={targetSectionId}
              onChange={(event) => setTargetSectionId(event.target.value)}
            >
              {targets.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.title}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Place it">
          {(field) => (
            <Select
              {...field}
              value={place}
              onChange={(event) => setPlace(event.target.value as 'end' | 'start')}
            >
              <option value="end">At the end of the section</option>
              <option value="start">At the start of the section</option>
            </Select>
          )}
        </Field>
        <DialogButtons busy={busy} submitLabel="Move lesson" onClose={onClose} />
      </form>
    </Dialog>
  );
}
