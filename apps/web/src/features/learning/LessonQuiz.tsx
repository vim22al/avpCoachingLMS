import type { QuizAttemptResult, StudentQuiz } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleX, ListChecks } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { formatDateTime } from '../../lib/dates';
import { errorMessage } from '../../lib/form-errors';
import { fetchQuizAttempts, fetchStudentQuiz, quizKeys, submitQuizAttempt } from '../quizzes/api';

type Answers = Record<string, string[]>;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function attemptsLine(quiz: StudentQuiz): string {
  if (quiz.maxAttempts === null) return `${plural(quiz.attemptsUsed, 'attempt')} used · unlimited`;
  return `${quiz.attemptsUsed} of ${quiz.maxAttempts} attempts used`;
}

function AttemptHistory({ lessonId }: { lessonId: string }) {
  const attempts = useQuery({
    queryKey: quizKeys.attempts(lessonId),
    queryFn: () => fetchQuizAttempts(lessonId),
  });
  if (!attempts.data || attempts.data.length === 0) return null;
  return (
    <section aria-labelledby="quiz-attempts-heading" className="flex flex-col gap-2">
      <h3 id="quiz-attempts-heading" className="text-sm font-semibold text-ink">
        Your attempts
      </h3>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {attempts.data.map((attempt) => (
          <li key={attempt.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
            <span className="font-medium text-ink">Attempt {attempt.attemptNumber}</span>
            <span className="text-muted">{formatDateTime(attempt.submittedAt)}</span>
            <span className="ml-auto tabular-nums">{attempt.scorePercent}%</span>
            {attempt.passed ? (
              <Badge variant="success">Passed</Badge>
            ) : (
              <Badge variant="danger">Not passed</Badge>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ResultView({
  quiz,
  result,
  onRetake,
}: {
  quiz: StudentQuiz;
  result: QuizAttemptResult;
  onRetake: () => void;
}) {
  const correct = result.questions.filter((question) => question.correct).length;
  const canRetake = result.attemptsRemaining === null || result.attemptsRemaining > 0;
  return (
    <div className="flex flex-col gap-4">
      <Alert
        variant={result.passed ? 'success' : 'warning'}
        title={
          result.passed
            ? `You passed with ${result.scorePercent}%`
            : `You scored ${result.scorePercent}% — ${quiz.passingPercent}% is needed to pass`
        }
      >
        {correct} of {result.questions.length} questions right.
        {result.passed && result.lessonCompleted && ' This lesson is now complete.'}
        {result.attemptsRemaining !== null &&
          ` ${plural(result.attemptsRemaining, 'attempt')} left.`}
      </Alert>
      <ol className="flex flex-col gap-2" aria-label="Your answers">
        {result.questions.map((item, index) => {
          const question = quiz.questions.find((q) => q.id === item.questionId);
          return (
            <li key={item.questionId} className="flex items-start gap-2 text-sm">
              {item.correct ? (
                <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
              ) : (
                <CircleX aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
              )}
              <span className="min-w-0 break-words text-ink">
                <span className="font-medium">Question {index + 1}:</span> {question?.prompt ?? ''}{' '}
                <span className={item.correct ? 'text-success' : 'text-danger'}>
                  {item.correct ? 'Correct' : 'Incorrect'}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
      {canRetake ? (
        <div>
          <Button variant="secondary" onClick={onRetake}>
            Try again
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted">You have used every attempt for this quiz.</p>
      )}
    </div>
  );
}

function QuizForm({
  quiz,
  onSubmitted,
  onCancel,
}: {
  quiz: StudentQuiz;
  onSubmitted: (result: QuizAttemptResult) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [answers, setAnswers] = useState<Answers>({});
  const submit = useMutation({
    mutationFn: () =>
      submitQuizAttempt(quiz.lessonId, {
        answers: Object.entries(answers)
          .filter(([, optionIds]) => optionIds.length > 0)
          .map(([questionId, optionIds]) => ({ questionId, optionIds })),
      }),
    onSuccess: onSubmitted,
    onError: (error) => {
      // Someone else's tab may have used the last attempt: show the server's numbers.
      if (isApiError(error, 'ATTEMPT_LIMIT_REACHED')) {
        void queryClient.invalidateQueries({ queryKey: quizKeys.student(quiz.lessonId) });
      }
    },
  });
  const unanswered = quiz.questions.filter((q) => (answers[q.id] ?? []).length === 0).length;

  const choose = (questionId: string, optionId: string, single: boolean, checked: boolean) =>
    setAnswers((current) => {
      const chosen = current[questionId] ?? [];
      const next = single
        ? [optionId]
        : checked
          ? [...chosen, optionId]
          : chosen.filter((id) => id !== optionId);
      return { ...current, [questionId]: next };
    });

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit.mutate();
  };

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      {submit.error !== null &&
        (isApiError(submit.error, 'ATTEMPT_LIMIT_REACHED') ? (
          <Alert variant="error" title="No attempts left">
            You have used all the attempts this quiz allows, so this answer was not graded.
          </Alert>
        ) : (
          <Alert variant="error">{errorMessage(submit.error)}</Alert>
        ))}
      <ol className="flex flex-col gap-4">
        {quiz.questions.map((question, index) => {
          const single = question.type === 'SINGLE';
          return (
            <li key={question.id}>
              <fieldset className="flex flex-col gap-2 rounded-lg border border-border p-4">
                <legend className="px-1 text-sm font-semibold break-words text-ink">
                  {index + 1}. {question.prompt}
                </legend>
                <p className="text-xs text-muted">
                  {single ? 'Choose one answer' : 'Choose every correct answer'} ·{' '}
                  {plural(question.points, 'point')}
                </p>
                {question.options.map((option) => (
                  <label
                    key={option.id}
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 text-sm text-ink hover:bg-background"
                  >
                    <input
                      type={single ? 'radio' : 'checkbox'}
                      name={`question-${question.id}`}
                      className="size-4 shrink-0 accent-primary"
                      checked={(answers[question.id] ?? []).includes(option.id)}
                      onChange={(event) =>
                        choose(question.id, option.id, single, event.target.checked)
                      }
                    />
                    <span className="break-words">{option.text}</span>
                  </label>
                ))}
              </fieldset>
            </li>
          );
        })}
      </ol>
      {unanswered > 0 && (
        <p className="text-sm text-muted" aria-live="polite">
          {plural(unanswered, 'question')} unanswered — unanswered questions score zero.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={submit.isPending}>
          Submit answers
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={submit.isPending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * The quiz under a lesson (only while the `quizzes` feature is on and the lesson has a
 * published quiz). The server grades each attempt and says per question whether it was right;
 * passing marks the lesson complete, which `onCompleted` applies to the sidebar.
 */
export function LessonQuiz({
  lessonId,
  canTake,
  onCompleted,
}: {
  lessonId: string;
  /** Enrolled student (not a visitor or an admin preview): attempts are recorded. */
  canTake: boolean;
  onCompleted: (courseProgressPercent: number) => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [mode, setMode] = useState<'intro' | 'taking' | 'result'>('intro');
  const [result, setResult] = useState<QuizAttemptResult | null>(null);
  const quiz = useQuery({
    queryKey: quizKeys.student(lessonId),
    queryFn: () => fetchStudentQuiz(lessonId),
    retry: (failures, error) => !isApiError(error, 'NOT_FOUND') && failures < 2,
  });

  const onSubmitted = (next: QuizAttemptResult) => {
    setResult(next);
    setMode('result');
    void queryClient.invalidateQueries({ queryKey: quizKeys.student(lessonId) });
    if (next.passed && next.lessonCompleted) {
      onCompleted(next.courseProgressPercent);
      toast({ variant: 'success', title: 'Quiz passed', description: 'Lesson completed.' });
    }
  };

  // No quiz after all (flag switched off, quiz unpublished): show nothing.
  if (isApiError(quiz.error, 'NOT_FOUND')) return null;

  return (
    <section
      aria-labelledby="lesson-quiz-heading"
      className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center gap-2">
        <ListChecks aria-hidden="true" className="size-5 text-primary" />
        <h2 id="lesson-quiz-heading" className="text-lg font-semibold text-ink">
          {quiz.data?.title ?? 'Quiz'}
        </h2>
        {quiz.data?.passed && <Badge variant="success">Passed</Badge>}
      </div>

      {quiz.isPending ? (
        <div role="status">
          <span className="sr-only">Loading the quiz</span>
          <Skeleton className="h-20 w-full" />
        </div>
      ) : quiz.isError ? (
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
      ) : mode === 'taking' ? (
        <QuizForm quiz={quiz.data} onSubmitted={onSubmitted} onCancel={() => setMode('intro')} />
      ) : mode === 'result' && result ? (
        <ResultView quiz={quiz.data} result={result} onRetake={() => setMode('taking')} />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">
            {plural(quiz.data.questions.length, 'question')} · pass mark {quiz.data.passingPercent}%
            {canTake && ` · ${attemptsLine(quiz.data)}`}
            {canTake &&
              quiz.data.bestScorePercent !== null &&
              ` · best score ${quiz.data.bestScorePercent}%`}
          </p>
          {!canTake ? (
            <p className="text-sm text-muted">Enroll in the course to take this quiz.</p>
          ) : quiz.data.attemptsRemaining === 0 ? (
            <Alert variant={quiz.data.passed ? 'info' : 'warning'}>
              You have used all {quiz.data.maxAttempts} attempts for this quiz.
            </Alert>
          ) : (
            <div>
              <Button onClick={() => setMode('taking')}>
                {quiz.data.attemptsUsed > 0 ? 'Retake quiz' : 'Start quiz'}
              </Button>
            </div>
          )}
        </div>
      )}

      {canTake && mode !== 'taking' && <AttemptHistory lessonId={lessonId} />}
    </section>
  );
}
