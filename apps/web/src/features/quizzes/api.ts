import type {
  AdminQuiz,
  QuizAttemptListResponse,
  QuizAttemptResult,
  QuizAttemptSummary,
  StudentQuiz,
  SubmitQuizAttemptRequest,
  UpsertQuizRequest,
} from '@avp/shared';
import { apiData, apiRequest } from '../../lib/api-client';

// Lesson quizzes (docs/API.md §9), behind the `quizzes` feature flag: every route answers 404
// while it is off. The server grades attempts; the student side never learns the right answers.

const id = (value: string) => encodeURIComponent(value);

// ─────────────── Admin ───────────────

/** GET /admin/lessons/:lessonId/quiz — 404 when the lesson has no quiz (or the flag is off). */
export function fetchAdminQuiz(lessonId: string): Promise<AdminQuiz> {
  return apiData<AdminQuiz>(`/admin/lessons/${id(lessonId)}/quiz`);
}

/** PUT creates or replaces the quiz (questions and options matched by id). */
export function saveAdminQuiz(lessonId: string, input: UpsertQuizRequest): Promise<AdminQuiz> {
  return apiData<AdminQuiz>(`/admin/lessons/${id(lessonId)}/quiz`, { method: 'PUT', json: input });
}

export function deleteAdminQuiz(lessonId: string): Promise<void> {
  return apiRequest(`/admin/lessons/${id(lessonId)}/quiz`, { method: 'DELETE' });
}

// ─────────────── Student ───────────────

export function fetchStudentQuiz(lessonId: string): Promise<StudentQuiz> {
  return apiData<StudentQuiz>(`/learn/lessons/${id(lessonId)}/quiz`);
}

export async function fetchQuizAttempts(lessonId: string): Promise<QuizAttemptSummary[]> {
  const body = await apiRequest<QuizAttemptListResponse>(
    `/learn/lessons/${id(lessonId)}/quiz/attempts`,
  );
  return body.data;
}

export function submitQuizAttempt(
  lessonId: string,
  input: SubmitQuizAttemptRequest,
): Promise<QuizAttemptResult> {
  return apiData<QuizAttemptResult>(`/learn/lessons/${id(lessonId)}/quiz/attempts`, {
    method: 'POST',
    json: input,
  });
}

export const quizKeys = {
  admin: (lessonId: string) => ['admin', 'quiz', lessonId] as const,
  student: (lessonId: string) => ['learn', 'quiz', lessonId] as const,
  attempts: (lessonId: string) => ['learn', 'quiz', lessonId, 'attempts'] as const,
};
