import type {
  AdminCourseDetail,
  AdminLesson,
  AdminSection,
  CreateLessonRequest,
  LessonType,
  UpdateLessonRequest,
} from '@avp/shared';
import {
  createLessonRequestSchema,
  LESSON_TITLE_MAX_LENGTH,
  LESSON_TYPES,
  SECTION_TITLE_MAX_LENGTH,
} from '@avp/shared';
import { useIsMutating } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  FileText,
  ListChecks,
  ListPlus,
  Pencil,
  PlayCircle,
  Plus,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent } from '../../components/ui/Card';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { Field, Input, Select } from '../../components/ui/Input';
import { cn } from '../../lib/cn';
import { formatClock, formatTotalDuration, pluralize } from '../../lib/duration';
import { zodFieldErrors } from '../../lib/form-errors';
import { VideoStatusBadge } from '../admin-videos/labels';
import { VideoPreviewDialog } from '../admin-videos/VideoPreviewDialog';
import {
  createLesson,
  createSection,
  deleteLesson,
  deleteSection,
  moveLesson,
  reorderLessons,
  reorderSections,
  updateLesson,
  updateSection,
} from './api';
import { useCurriculumMutation } from './hooks';
import {
  EditLessonDialog,
  LESSON_TYPE_LABELS,
  MoveLessonDialog,
  TitleDialog,
} from './LessonDialogs';
import { adminCourseKeys } from './query-keys';
import { QuizEditorDialog } from './QuizEditorDialog';
import { moveItem, ReorderButtons, useReorderFocus } from './reorder';
import { useFeatures } from '../site/hooks';

type DialogState =
  | { kind: 'rename-section'; section: AdminSection }
  | { kind: 'delete-section'; section: AdminSection }
  | { kind: 'edit-lesson'; lesson: AdminLesson }
  | { kind: 'move-lesson'; lesson: AdminLesson }
  | { kind: 'delete-lesson'; lesson: AdminLesson }
  | { kind: 'watch-lesson'; lesson: AdminLesson }
  | { kind: 'quiz'; lesson: AdminLesson }
  | null;

/** Every curriculum mutation of one course (each toasts on success/failure). */
function useCurriculumActions(courseId: string) {
  return {
    addSection: useCurriculumMutation(courseId, (title: string) => createSection(courseId, title), {
      success: 'Section added',
      error: 'Could not add the section',
    }),
    reorderSections: useCurriculumMutation(
      courseId,
      (sectionIds: string[]) => reorderSections(courseId, sectionIds),
      { error: 'Could not reorder the sections' },
    ),
    renameSection: useCurriculumMutation(
      courseId,
      ({ sectionId, title }: { sectionId: string; title: string }) =>
        updateSection(sectionId, title),
      { success: 'Section renamed', error: 'Could not rename the section' },
    ),
    deleteSection: useCurriculumMutation(courseId, deleteSection, {
      success: 'Section deleted',
      error: 'Could not delete the section',
    }),
    addLesson: useCurriculumMutation(
      courseId,
      ({ sectionId, input }: { sectionId: string; input: CreateLessonRequest }) =>
        createLesson(sectionId, input),
      { success: 'Lesson added', error: 'Could not add the lesson' },
    ),
    reorderLessons: useCurriculumMutation(
      courseId,
      ({ sectionId, lessonIds }: { sectionId: string; lessonIds: string[] }) =>
        reorderLessons(sectionId, lessonIds),
      { error: 'Could not reorder the lessons' },
    ),
    updateLesson: useCurriculumMutation(
      courseId,
      ({ lessonId, changes }: { lessonId: string; changes: UpdateLessonRequest }) =>
        updateLesson(lessonId, changes),
      { success: 'Lesson saved', error: 'Could not save the lesson' },
    ),
    moveLesson: useCurriculumMutation(
      courseId,
      ({
        lessonId,
        targetSectionId,
        position,
      }: {
        lessonId: string;
        targetSectionId: string;
        position?: number;
      }) =>
        moveLesson(lessonId, {
          targetSectionId,
          ...(position === undefined ? {} : { position }),
        }),
      { success: 'Lesson moved', error: 'Could not move the lesson' },
    ),
    deleteLesson: useCurriculumMutation(courseId, deleteLesson, {
      success: 'Lesson deleted',
      error: 'Could not delete the lesson',
    }),
  };
}

type CurriculumActions = ReturnType<typeof useCurriculumActions>;

/**
 * The curriculum builder: sections and lessons in order. Reordering uses plain up/down buttons
 * (the keyboard path); every change is saved at once and the server's order replaces ours.
 */
export function CurriculumBuilder({ course }: { course: AdminCourseDetail }) {
  const actions = useCurriculumActions(course.id);
  const { quizzes } = useFeatures();
  const busy = useIsMutating({ mutationKey: adminCourseKeys.curriculumMutation(course.id) }) > 0;
  const [dialog, setDialog] = useState<DialogState>(null);
  const focusAfterMove = useReorderFocus(course.sections);
  const sections = course.sections;
  const closeDialog = () => setDialog(null);
  // The dialogs show their mutation's error, which is shared by every row: clear a failure left
  // over from an earlier action (e.g. an inline publish) before the dialog opens.
  const openDialog = (next: DialogState) => {
    if (next?.kind === 'edit-lesson') actions.updateLesson.reset();
    if (next?.kind === 'rename-section') actions.renameSection.reset();
    setDialog(next);
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    const section = sections[index];
    if (!section) return;
    focusAfterMove(`section-${section.id}`, delta === -1 ? 'up' : 'down');
    actions.reorderSections.mutate(moveItem(sections, index, delta).map((item) => item.id));
  };

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted">
        {pluralize(sections.length, 'section')} ·{' '}
        {pluralize(
          sections.reduce((count, section) => count + section.lessons.length, 0),
          'lesson',
        )}
        {course.totalDurationSeconds > 0 &&
          ` · ${formatTotalDuration(course.totalDurationSeconds)} published`}
        . Only published lessons are shown to students.
      </p>

      {sections.length === 0 ? (
        <EmptyState
          icon={ListPlus}
          title="No sections yet"
          description="Sections group the lessons of a course, e.g. “Getting started”. Add the first one below."
        />
      ) : (
        <ol className="flex flex-col gap-4">
          {sections.map((section, index) => (
            <li key={section.id}>
              <SectionCard
                section={section}
                index={index}
                sectionCount={sections.length}
                busy={busy}
                actions={actions}
                onMoveSection={(delta) => moveSection(index, delta)}
                focusAfterMove={focusAfterMove}
                openDialog={openDialog}
                quizzes={quizzes}
              />
            </li>
          ))}
        </ol>
      )}

      <AddSectionForm
        busy={actions.addSection.isPending}
        disabled={busy}
        onAdd={(title, done) => actions.addSection.mutate(title, { onSuccess: done })}
      />

      {dialog?.kind === 'rename-section' && (
        <TitleDialog
          title="Rename section"
          label="Section title"
          initial={dialog.section.title}
          maxLength={SECTION_TITLE_MAX_LENGTH}
          submitLabel="Save"
          busy={actions.renameSection.isPending}
          error={actions.renameSection.error}
          onSubmit={(title) =>
            actions.renameSection.mutate(
              { sectionId: dialog.section.id, title },
              { onSuccess: closeDialog },
            )
          }
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'delete-section' && (
        <ConfirmDialog
          open
          title="Delete this section?"
          description={`“${dialog.section.title}” will be removed. Only empty sections can be deleted: move or delete its lessons first.`}
          confirmLabel="Delete section"
          destructive
          loading={actions.deleteSection.isPending}
          onConfirm={() =>
            actions.deleteSection.mutate(dialog.section.id, { onSettled: closeDialog })
          }
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'quiz' && <QuizEditorDialog lesson={dialog.lesson} onClose={closeDialog} />}
      {dialog?.kind === 'edit-lesson' && (
        <EditLessonDialog
          lesson={dialog.lesson}
          onOpenQuiz={
            quizzes ? () => openDialog({ kind: 'quiz', lesson: dialog.lesson }) : undefined
          }
          busy={actions.updateLesson.isPending}
          error={actions.updateLesson.error}
          onSubmit={(changes) =>
            actions.updateLesson.mutate(
              { lessonId: dialog.lesson.id, changes },
              { onSuccess: closeDialog },
            )
          }
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'move-lesson' && (
        <MoveLessonDialog
          lesson={dialog.lesson}
          sections={sections}
          busy={actions.moveLesson.isPending}
          onSubmit={(targetSectionId, position) =>
            actions.moveLesson.mutate(
              { lessonId: dialog.lesson.id, targetSectionId, position },
              { onSuccess: closeDialog },
            )
          }
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'watch-lesson' && (
        <VideoPreviewDialog
          source={{ kind: 'lesson', id: dialog.lesson.id }}
          title={dialog.lesson.title}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'delete-lesson' && (
        <ConfirmDialog
          open
          title="Delete this lesson?"
          description={`“${dialog.lesson.title}” will be removed from the course. If students have already made progress on it, it is hidden rather than erased so their history stays intact.`}
          confirmLabel="Delete lesson"
          destructive
          loading={actions.deleteLesson.isPending}
          onConfirm={() =>
            actions.deleteLesson.mutate(dialog.lesson.id, { onSettled: closeDialog })
          }
          onClose={closeDialog}
        />
      )}
    </div>
  );
}

interface SectionCardProps {
  section: AdminSection;
  index: number;
  sectionCount: number;
  busy: boolean;
  actions: CurriculumActions;
  onMoveSection: (delta: -1 | 1) => void;
  focusAfterMove: (key: string, direction: 'up' | 'down') => void;
  openDialog: (dialog: DialogState) => void;
  quizzes: boolean;
}

function SectionCard({
  section,
  index,
  sectionCount,
  busy,
  actions,
  onMoveSection,
  focusAfterMove,
  openDialog,
  quizzes,
}: SectionCardProps) {
  const headingId = `section-heading-${section.id}`;
  const label = `section “${section.title}”`;

  const moveLessonBy = (lessonIndex: number, delta: -1 | 1) => {
    const lesson = section.lessons[lessonIndex];
    if (!lesson) return;
    focusAfterMove(`lesson-${lesson.id}`, delta === -1 ? 'up' : 'down');
    actions.reorderLessons.mutate({
      sectionId: section.id,
      lessonIds: moveItem(section.lessons, lessonIndex, delta).map((item) => item.id),
    });
  };

  return (
    <Card>
      <section aria-labelledby={headingId}>
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-4">
          <h2 id={headingId} className="min-w-0 flex-1 font-semibold break-words text-ink">
            <span className="text-muted">Section {index + 1}: </span>
            {section.title}
          </h2>
          <ReorderButtons
            itemKey={`section-${section.id}`}
            label={label}
            index={index}
            count={sectionCount}
            busy={busy}
            onMove={onMoveSection}
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => openDialog({ kind: 'rename-section', section })}
            aria-label={`Rename ${label}`}
          >
            <Pencil aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">Rename</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => openDialog({ kind: 'delete-section', section })}
            aria-label={`Delete ${label}`}
          >
            <Trash2 aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">Delete</span>
          </Button>
        </div>
        <CardContent className="flex flex-col gap-4">
          {section.lessons.length === 0 ? (
            <p className="text-sm text-muted">No lessons in this section yet.</p>
          ) : (
            <ol
              aria-label={`Lessons in ${section.title}`}
              className="flex flex-col divide-y divide-border"
            >
              {section.lessons.map((lesson, lessonIndex) => (
                <LessonRow
                  key={lesson.id}
                  lesson={lesson}
                  index={lessonIndex}
                  count={section.lessons.length}
                  canMove={sectionCount > 1}
                  busy={busy}
                  actions={actions}
                  onMove={(delta) => moveLessonBy(lessonIndex, delta)}
                  openDialog={openDialog}
                  quizzes={quizzes}
                />
              ))}
            </ol>
          )}
          <AddLessonForm
            sectionTitle={section.title}
            disabled={busy}
            busy={
              actions.addLesson.isPending && actions.addLesson.variables.sectionId === section.id
            }
            onAdd={(input, done) =>
              actions.addLesson.mutate({ sectionId: section.id, input }, { onSuccess: done })
            }
          />
        </CardContent>
      </section>
    </Card>
  );
}

interface LessonRowProps {
  lesson: AdminLesson;
  index: number;
  count: number;
  canMove: boolean;
  busy: boolean;
  actions: CurriculumActions;
  onMove: (delta: -1 | 1) => void;
  openDialog: (dialog: DialogState) => void;
  /** The `quizzes` feature is on: offer the quiz editor. */
  quizzes: boolean;
}

function LessonRow({
  lesson,
  index,
  count,
  canMove,
  busy,
  actions,
  onMove,
  openDialog,
  quizzes,
}: LessonRowProps) {
  const Icon = lesson.type === 'VIDEO' ? PlayCircle : FileText;
  const label = `lesson “${lesson.title}”`;
  const needsYoutubeConfirmation =
    lesson.video?.provider === 'YOUTUBE' && lesson.youtubeRiskAcknowledgedAt === null;
  const patch = (changes: UpdateLessonRequest) =>
    actions.updateLesson.mutate({ lessonId: lesson.id, changes });

  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 text-sm font-medium break-words text-ink">
          <span className="sr-only">{LESSON_TYPE_LABELS[lesson.type]} lesson: </span>
          {lesson.title}
        </span>
        <span className="flex flex-wrap items-center gap-1">
          {lesson.isPublished ? (
            <Badge variant="success">Published</Badge>
          ) : (
            <Badge>Unpublished</Badge>
          )}
          {lesson.isPreview && <Badge variant="primary">Preview</Badge>}
          {lesson.type === 'VIDEO' && !lesson.video && (
            <Badge variant="warning">No video yet</Badge>
          )}
          {lesson.video && lesson.video.status !== 'READY' && (
            <VideoStatusBadge status={lesson.video.status} />
          )}
          {lesson.durationSeconds !== null && (
            <span className="text-xs text-muted tabular-nums">
              {formatClock(lesson.durationSeconds)}
            </span>
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <ReorderButtons
          itemKey={`lesson-${lesson.id}`}
          label={label}
          index={index}
          count={count}
          busy={busy}
          onMove={onMove}
        />
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          aria-pressed={lesson.isPreview}
          onClick={() => patch({ isPreview: !lesson.isPreview })}
          aria-label={`Free preview for ${label}`}
        >
          Preview
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => patch({ isPublished: !lesson.isPublished })}
          aria-label={`${lesson.isPublished ? 'Unpublish' : 'Publish'} ${label}`}
        >
          {lesson.isPublished ? 'Unpublish' : 'Publish'}
        </Button>
        {lesson.video?.status === 'READY' && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => openDialog({ kind: 'watch-lesson', lesson })}
            aria-label={`Watch the video of ${label}`}
          >
            <PlayCircle aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">Watch</span>
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => openDialog({ kind: 'edit-lesson', lesson })}
          aria-label={`Edit ${label}`}
        >
          <Pencil aria-hidden="true" className="size-4" />
          <span className="hidden sm:inline">Edit</span>
        </Button>
        {quizzes && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => openDialog({ kind: 'quiz', lesson })}
            aria-label={`Quiz for ${label}`}
          >
            <ListChecks aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">Quiz</span>
          </Button>
        )}
        {canMove && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => openDialog({ kind: 'move-lesson', lesson })}
            aria-label={`Move ${label} to another section`}
          >
            <ArrowRightLeft aria-hidden="true" className="size-4" />
            <span className="hidden sm:inline">Move</span>
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => openDialog({ kind: 'delete-lesson', lesson })}
          aria-label={`Delete ${label}`}
        >
          <Trash2 aria-hidden="true" className="size-4" />
          <span className="hidden sm:inline">Delete</span>
        </Button>
      </div>
      {needsYoutubeConfirmation && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/30 bg-warning-light p-3 text-sm text-ink">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
          <span className="flex-1">
            This lesson uses a YouTube video, which anyone with the link can watch. A paid course
            can only be published after you confirm this.
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => patch({ acknowledgeYoutubeRisk: true })}
          >
            I understand
          </Button>
        </div>
      )}
    </li>
  );
}

function AddSectionForm({
  busy,
  disabled,
  onAdd,
}: {
  busy: boolean;
  /** Another curriculum change is being saved (adding now could race a reorder). */
  disabled: boolean;
  onAdd: (title: string, done: () => void) => void;
}) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | undefined>();

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;
    if (title.trim() === '') {
      setError('Enter a section title');
      return;
    }
    setError(undefined);
    onAdd(title.trim(), () => setTitle(''));
  };

  return (
    <Card>
      <CardContent>
        <form noValidate onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Field label="New section title" error={error} className="flex-1">
            {(field) => (
              <Input
                {...field}
                value={title}
                maxLength={SECTION_TITLE_MAX_LENGTH}
                onChange={(event) => setTitle(event.target.value)}
              />
            )}
          </Field>
          <Button type="submit" loading={busy} disabled={disabled}>
            <Plus aria-hidden="true" className="size-4" />
            Add section
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function AddLessonForm({
  sectionTitle,
  busy,
  disabled,
  onAdd,
}: {
  sectionTitle: string;
  busy: boolean;
  /** Another curriculum change is being saved (adding now could race a reorder). */
  disabled: boolean;
  onAdd: (input: CreateLessonRequest, done: () => void) => void;
}) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<LessonType>('VIDEO');
  const [error, setError] = useState<string | undefined>();

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;
    const parsed = createLessonRequestSchema.safeParse({ title, type });
    if (!parsed.success) {
      setError(zodFieldErrors(parsed.error).title ?? 'Check the lesson details');
      return;
    }
    setError(undefined);
    onAdd(parsed.data, () => setTitle(''));
  };

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label={`Add a lesson to ${sectionTitle}`}
      className={cn(
        'flex flex-col gap-3 rounded-lg border border-dashed border-border p-3',
        'sm:flex-row sm:items-end',
      )}
    >
      <Field label="New lesson title" error={error} className="flex-1">
        {(field) => (
          <Input
            {...field}
            value={title}
            maxLength={LESSON_TITLE_MAX_LENGTH}
            onChange={(event) => setTitle(event.target.value)}
          />
        )}
      </Field>
      <Field label="Type" className="sm:w-32">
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
      <Button type="submit" variant="secondary" loading={busy} disabled={disabled}>
        <Plus aria-hidden="true" className="size-4" />
        Add lesson
      </Button>
    </form>
  );
}
