import type { AdminLesson, AdminQuiz, QuizQuestionType, UpsertQuizRequest } from '@avp/shared';
import { QUIZ_MAX_OPTIONS, QUIZ_MAX_QUESTIONS, QUIZ_MIN_OPTIONS } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field, Input, Select, Textarea } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { apiFieldErrors, errorMessage, type FieldErrors } from '../../lib/form-errors';
import { deleteAdminQuiz, fetchAdminQuiz, quizKeys, saveAdminQuiz } from '../quizzes/api';
import {
  emptyQuiz,
  newOption,
  newQuestion,
  quizToValues,
  toQuizRequest,
  type OptionValues,
  type QuestionValues,
  type QuizValues,
} from './quiz-form';

const TYPE_LABELS: Record<QuizQuestionType, string> = {
  SINGLE: 'One correct answer',
  MULTIPLE: 'Several correct answers',
};

/** Why a 409 HAS_ATTEMPTS happened and what to do instead. */
function HasAttemptsAlert({ error }: { error: unknown }) {
  return (
    <Alert variant="error" title="Students have already answered this quiz">
      {errorMessage(error)} Questions and options that students have answered must stay so their
      results remain meaningful: put them back (close without saving to discard your changes), or
      unpublish the quiz to hide it from students.
    </Alert>
  );
}

function QuestionEditor({
  question,
  index,
  errors,
  onChange,
  onRemove,
  canRemove,
}: {
  question: QuestionValues;
  index: number;
  errors: FieldErrors;
  onChange: (question: QuestionValues) => void;
  onRemove: () => void;
  canRemove: boolean;
}) {
  const path = `questions.${index}`;
  const number = index + 1;
  const setOption = (optionIndex: number, changes: Partial<OptionValues>) =>
    onChange({
      ...question,
      options: question.options.map((option, i) => {
        if (i === optionIndex) return { ...option, ...changes };
        // One correct answer: marking one clears the others.
        if (changes.isCorrect && question.type === 'SINGLE') return { ...option, isCorrect: false };
        return option;
      }),
    });
  const setType = (type: QuizQuestionType) => {
    let options = question.options;
    if (type === 'SINGLE') {
      const first = options.findIndex((option) => option.isCorrect);
      options = options.map((option, i) => ({ ...option, isCorrect: i === first }));
    }
    onChange({ ...question, type, options });
  };
  const optionsError = errors[`${path}.options`];

  return (
    <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <legend className="px-1 text-sm font-semibold text-ink">Question {number}</legend>
      <Field label={`Question ${number} text`} required error={errors[`${path}.prompt`]}>
        {(field) => (
          <Textarea
            {...field}
            rows={2}
            maxLength={2000}
            value={question.prompt}
            onChange={(event) => onChange({ ...question, prompt: event.target.value })}
          />
        )}
      </Field>
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <Field label={`Question ${number} answer type`} error={errors[`${path}.type`]}>
          {(field) => (
            <Select
              {...field}
              value={question.type}
              onChange={(event) => setType(event.target.value as QuizQuestionType)}
            >
              <option value="SINGLE">{TYPE_LABELS.SINGLE}</option>
              <option value="MULTIPLE">{TYPE_LABELS.MULTIPLE}</option>
            </Select>
          )}
        </Field>
        <Field label={`Question ${number} points`} error={errors[`${path}.points`]}>
          {(field) => (
            <Input
              {...field}
              inputMode="numeric"
              value={question.points}
              onChange={(event) => onChange({ ...question, points: event.target.value })}
            />
          )}
        </Field>
      </div>
      <div role="group" aria-label={`Question ${number} options`} className="flex flex-col gap-2">
        <p className="text-sm font-medium text-ink">
          Options{' '}
          <span className="font-normal text-muted">
            ({question.type === 'SINGLE' ? 'mark the correct one' : 'mark every correct one'})
          </span>
        </p>
        {question.options.map((option, optionIndex) => {
          const label = `Question ${number} option ${optionIndex + 1}`;
          const textError = errors[`${path}.options.${optionIndex}.text`];
          return (
            <div key={option.key} className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <label className="flex min-h-11 shrink-0 items-center gap-2 text-sm text-ink">
                  <input
                    type={question.type === 'SINGLE' ? 'radio' : 'checkbox'}
                    name={`correct-${question.key}`}
                    className="size-4 accent-primary"
                    checked={option.isCorrect}
                    onChange={(event) =>
                      setOption(optionIndex, { isCorrect: event.target.checked })
                    }
                    aria-label={`${label} is correct`}
                  />
                  <span aria-hidden="true">Correct</span>
                </label>
                <Input
                  aria-label={`${label} text`}
                  aria-invalid={textError ? true : undefined}
                  maxLength={500}
                  value={option.text}
                  onChange={(event) => setOption(optionIndex, { text: event.target.value })}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={question.options.length <= QUIZ_MIN_OPTIONS}
                  aria-label={`Remove ${label}`}
                  onClick={() =>
                    onChange({
                      ...question,
                      options: question.options.filter((_, i) => i !== optionIndex),
                    })
                  }
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </div>
              {textError && <p className="text-sm font-medium text-danger">{textError}</p>}
            </div>
          );
        })}
        {optionsError && <p className="text-sm font-medium text-danger">{optionsError}</p>}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={question.options.length >= QUIZ_MAX_OPTIONS}
            onClick={() => onChange({ ...question, options: [...question.options, newOption()] })}
          >
            <Plus aria-hidden="true" className="size-4" />
            Add option<span className="sr-only"> to question {number}</span>
          </Button>
          <Button variant="ghost" size="sm" disabled={!canRemove} onClick={onRemove}>
            <Trash2 aria-hidden="true" className="size-4" />
            Remove question {number}
          </Button>
        </div>
      </div>
    </fieldset>
  );
}

function QuizForm({
  lesson,
  quiz,
  onClose,
}: {
  lesson: AdminLesson;
  quiz: AdminQuiz | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [values, setValues] = useState<QuizValues>(() =>
    quiz ? quizToValues(quiz) : emptyQuiz(lesson.title),
  );
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = <K extends keyof QuizValues>(key: K, value: QuizValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const save = useMutation({
    mutationFn: (body: UpsertQuizRequest) => saveAdminQuiz(lesson.id, body),
    onSuccess: (saved) => {
      queryClient.setQueryData(quizKeys.admin(lesson.id), saved);
      toast({ variant: 'success', title: 'Quiz saved' });
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteAdminQuiz(lesson.id),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: quizKeys.admin(lesson.id) });
      toast({ variant: 'success', title: 'Quiz deleted' });
      onClose();
    },
    onSettled: () => setConfirmDelete(false),
  });

  const errors: FieldErrors = { ...apiFieldErrors(save.error), ...clientErrors };
  const hasAttempts = isApiError(save.error, 'HAS_ATTEMPTS');
  const otherSaveError =
    save.error && !hasAttempts && Object.keys(apiFieldErrors(save.error)).length === 0
      ? errorMessage(save.error)
      : null;
  const listError = errors.questions;

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = toQuizRequest(values);
    if (!result.ok) {
      save.reset();
      setClientErrors(result.errors);
      return;
    }
    setClientErrors({});
    save.mutate(result.body);
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      {quiz && quiz.attemptCount > 0 && (
        <Alert variant="info">
          Students have submitted {quiz.attemptCount.toLocaleString('en-IN')} attempt
          {quiz.attemptCount === 1 ? '' : 's'}. You can edit wording, points and settings, but
          questions and options they answered can’t be removed.
        </Alert>
      )}
      {hasAttempts && <HasAttemptsAlert error={save.error} />}
      {otherSaveError && <Alert variant="error">{otherSaveError}</Alert>}
      {Object.keys(clientErrors).length > 0 && (
        <Alert variant="error">Some fields need attention: see the messages below.</Alert>
      )}

      <Field label="Quiz title" required error={errors.title}>
        {(field) => (
          <Input
            {...field}
            maxLength={200}
            value={values.title}
            onChange={(event) => set('title', event.target.value)}
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Pass mark (%)"
          required
          hint="Passing marks the lesson complete."
          error={errors.passingPercent}
        >
          {(field) => (
            <Input
              {...field}
              inputMode="numeric"
              value={values.passingPercent}
              onChange={(event) => set('passingPercent', event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Attempts allowed"
          hint="Leave empty for unlimited attempts."
          error={errors.maxAttempts}
        >
          {(field) => (
            <Input
              {...field}
              inputMode="numeric"
              value={values.maxAttempts}
              onChange={(event) => set('maxAttempts', event.target.value)}
            />
          )}
        </Field>
      </div>
      <label className="flex min-h-11 items-start gap-3 text-sm text-ink">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={values.isPublished}
          onChange={(event) => set('isPublished', event.target.checked)}
        />
        <span>
          <span className="font-medium">Published</span>
          <span className="block text-muted">
            Students see the quiz under the lesson. Unpublish to hide it without losing results.
          </span>
        </span>
      </label>

      <div className="flex flex-col gap-3">
        <h3 className="text-base font-semibold text-ink">
          Questions <Badge>{values.questions.length}</Badge>
        </h3>
        {listError && <p className="text-sm font-medium text-danger">{listError}</p>}
        {values.questions.map((question, index) => (
          <QuestionEditor
            key={question.key}
            question={question}
            index={index}
            errors={errors}
            canRemove
            onChange={(next) =>
              set(
                'questions',
                values.questions.map((item, i) => (i === index ? next : item)),
              )
            }
            onRemove={() =>
              set(
                'questions',
                values.questions.filter((_, i) => i !== index),
              )
            }
          />
        ))}
        <div>
          <Button
            variant="secondary"
            disabled={values.questions.length >= QUIZ_MAX_QUESTIONS}
            onClick={() => set('questions', [...values.questions, newQuestion()])}
          >
            <Plus aria-hidden="true" className="size-4" />
            Add question
          </Button>
        </div>
      </div>

      {remove.error !== null &&
        (isApiError(remove.error, 'HAS_ATTEMPTS') ? (
          <Alert variant="error" title="This quiz can’t be deleted">
            {errorMessage(remove.error)} Unpublish it instead: students keep their results and no
            one new sees it.
          </Alert>
        ) : (
          <Alert variant="error">{errorMessage(remove.error)}</Alert>
        ))}

      <div className="flex flex-col-reverse gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
        {quiz &&
          (confirmDelete ? (
            <span
              role="group"
              aria-label="Confirm deleting the quiz"
              className="flex flex-wrap items-center gap-2 sm:mr-auto"
            >
              <span className="text-sm text-ink">Delete this quiz?</span>
              <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(false)}>
                Keep
              </Button>
              <Button
                variant="danger"
                size="sm"
                loading={remove.isPending}
                onClick={() => remove.mutate()}
              >
                Delete quiz
              </Button>
            </span>
          ) : (
            <Button
              variant="ghost"
              className="sm:mr-auto"
              onClick={() => {
                remove.reset();
                setConfirmDelete(true);
              }}
            >
              <Trash2 aria-hidden="true" className="size-4" />
              Delete quiz
            </Button>
          ))}
        <Button variant="secondary" className={quiz ? undefined : 'sm:ml-auto'} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          Save quiz
        </Button>
      </div>
    </form>
  );
}

/** Creates or edits the quiz of one lesson (only offered while the `quizzes` feature is on). */
export function QuizEditorDialog({
  lesson,
  onClose,
}: {
  lesson: AdminLesson;
  onClose: () => void;
}) {
  const quiz = useQuery({
    queryKey: quizKeys.admin(lesson.id),
    queryFn: () => fetchAdminQuiz(lesson.id),
    retry: (failures, error) => !isApiError(error, 'NOT_FOUND') && failures < 2,
    staleTime: 0,
  });
  const missing = isApiError(quiz.error, 'NOT_FOUND');

  return (
    <Dialog
      open
      size="lg"
      title={missing ? 'Add a quiz' : 'Edit quiz'}
      description={`Lesson: ${lesson.title}`}
      onClose={onClose}
    >
      {quiz.isPending ? (
        <div role="status" className="flex flex-col gap-3">
          <span className="sr-only">Loading the quiz</span>
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : quiz.isError && !missing ? (
        <Alert variant="error" title="We couldn't load the quiz">
          {errorMessage(quiz.error)}{' '}
          <button
            type="button"
            className="font-semibold text-primary underline"
            onClick={() => void quiz.refetch()}
          >
            Try again
          </button>
        </Alert>
      ) : (
        <QuizForm lesson={lesson} quiz={quiz.data ?? null} onClose={onClose} />
      )}
    </Dialog>
  );
}
