import type { AdminQuiz, QuizQuestionType, UpsertQuizRequest } from '@avp/shared';
import { upsertQuizRequestSchema } from '@avp/shared';
import { zodFieldErrors, type FieldErrors } from '../../lib/form-errors';

// The quiz editor's form state. Inputs stay strings while editing; `toQuizRequest` turns them
// into the PUT body and checks it with the shared schema (the server checks again).

export interface OptionValues {
  /** Stable React key (new options have no id yet). */
  key: string;
  id?: string;
  text: string;
  isCorrect: boolean;
}

export interface QuestionValues {
  key: string;
  id?: string;
  prompt: string;
  type: QuizQuestionType;
  points: string;
  options: OptionValues[];
}

export interface QuizValues {
  title: string;
  passingPercent: string;
  /** '' = unlimited. */
  maxAttempts: string;
  isPublished: boolean;
  questions: QuestionValues[];
}

let nextKey = 0;
export const newKey = () => `new-${++nextKey}`;

export const newOption = (): OptionValues => ({ key: newKey(), text: '', isCorrect: false });

export const newQuestion = (): QuestionValues => ({
  key: newKey(),
  prompt: '',
  type: 'SINGLE',
  points: '1',
  options: [newOption(), newOption()],
});

export function emptyQuiz(lessonTitle: string): QuizValues {
  return {
    title: `Quiz: ${lessonTitle}`.slice(0, 200),
    passingPercent: '60',
    maxAttempts: '',
    isPublished: false,
    questions: [newQuestion()],
  };
}

export function quizToValues(quiz: AdminQuiz): QuizValues {
  return {
    title: quiz.title,
    passingPercent: String(quiz.passingPercent),
    maxAttempts: quiz.maxAttempts === null ? '' : String(quiz.maxAttempts),
    isPublished: quiz.isPublished,
    questions: quiz.questions.map((question) => ({
      key: question.id,
      id: question.id,
      prompt: question.prompt,
      type: question.type,
      points: String(question.points),
      options: question.options.map((option) => ({
        key: option.id,
        id: option.id,
        text: option.text,
        isCorrect: option.isCorrect,
      })),
    })),
  };
}

/** A whole number from a field, or NaN (so the schema reports it). */
function whole(value: string): number {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

export function toQuizRequest(
  values: QuizValues,
): { ok: true; body: UpsertQuizRequest } | { ok: false; errors: FieldErrors } {
  const body = {
    title: values.title,
    passingPercent: whole(values.passingPercent),
    maxAttempts: values.maxAttempts.trim() === '' ? null : whole(values.maxAttempts),
    isPublished: values.isPublished,
    questions: values.questions.map((question) => ({
      ...(question.id ? { id: question.id } : {}),
      prompt: question.prompt,
      type: question.type,
      points: whole(question.points),
      options: question.options.map((option) => ({
        ...(option.id ? { id: option.id } : {}),
        text: option.text,
        isCorrect: option.isCorrect,
      })),
    })),
  };
  const parsed = upsertQuizRequestSchema.safeParse(body);
  if (!parsed.success) {
    const errors = zodFieldErrors(parsed.error);
    // Number fields that are not numbers get one plain message.
    for (const key of Object.keys(errors)) {
      if (errors[key]?.includes('expected number')) errors[key] = 'Enter a whole number';
    }
    return { ok: false, errors };
  }
  return { ok: true, body };
}
