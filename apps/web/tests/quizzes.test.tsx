import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { publicSite } from './helpers/admin';
import { ADMIN, apiErrorResponse, mockApi, signedInAs, STUDENT } from './helpers/api';
import { adminCourse, adminLesson, adminSection } from './helpers/courses';
import { learnCourse, textLesson } from './helpers/learning';
import { adminQuiz, QUIZ_IDS, quizResult, studentQuiz } from './helpers/phase10';
import { renderRoute } from './helpers/render';

const COURSE_PATH = '/admin/courses/course-1';
const QUIZ_API = '/admin/lessons/lesson-1/quiz';

const featureSite = (quizzes: boolean) => ({
  'GET /site': { body: { data: publicSite({ features: { quizzes, certificates: false } }) } },
});

function curriculumApi(quizzes: boolean, extra: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    ...signedInAs(ADMIN),
    ...featureSite(quizzes),
    [`GET ${COURSE_PATH}`]: {
      body: {
        data: adminCourse({
          sections: [adminSection({ lessons: [adminLesson({ title: 'Greetings' })] })],
        }),
      },
    },
    'GET /admin/categories': { body: { data: [] } },
    ...extra,
  });
}

describe('quiz editor (admin)', () => {
  it('is only offered while the quizzes feature is on', async () => {
    curriculumApi(false);
    renderRoute(`${COURSE_PATH}/curriculum`);

    expect(
      await screen.findByRole('button', { name: 'Edit lesson “Greetings”' }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Quiz for lesson “Greetings”' })).toBeNull();
  });

  it('checks a new quiz before sending it and PUTs the full body', async () => {
    const api = curriculumApi(true, {
      [`GET ${QUIZ_API}`]: apiErrorResponse(404, 'NOT_FOUND', 'No quiz'),
      [`PUT ${QUIZ_API}`]: { body: { data: adminQuiz() } },
    });
    renderRoute(`${COURSE_PATH}/curriculum`);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Quiz for lesson “Greetings”' }, { timeout: 5000 }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Add a quiz' });
    expect(within(dialog).getByLabelText(/^Quiz title/)).toHaveValue('Quiz: Greetings');
    expect(within(dialog).getByLabelText(/^Pass mark/)).toHaveValue('60');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save quiz' }));
    expect(
      await within(dialog).findByText('Some fields need attention: see the messages below.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Question 1 text/)).toHaveAccessibleDescription(
      'Question is required',
    );
    expect(within(dialog).getAllByText('Option text is required')).toHaveLength(2);

    await userEvent.type(within(dialog).getByLabelText(/^Question 1 text/), 'Say hello');
    await userEvent.type(within(dialog).getByLabelText('Question 1 option 1 text'), 'Hello');
    await userEvent.type(within(dialog).getByLabelText('Question 1 option 2 text'), 'Bye');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save quiz' }));
    expect(
      await within(dialog).findByText('A single-choice question needs exactly one correct option'),
    ).toBeInTheDocument();

    const pass = within(dialog).getByLabelText(/^Pass mark/);
    await userEvent.clear(pass);
    await userEvent.type(pass, '150');
    await userEvent.click(within(dialog).getByLabelText('Question 1 option 1 is correct'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save quiz' }));
    await waitFor(() => expect(pass).toBeInvalid());
    expect(api.callsTo('PUT', QUIZ_API)).toHaveLength(0);

    await userEvent.clear(pass);
    await userEvent.type(pass, '70');
    await userEvent.type(within(dialog).getByLabelText(/^Attempts allowed/), '2');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Published/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save quiz' }));

    expect(await screen.findByText('Quiz saved')).toBeInTheDocument();
    expect(api.callsTo('PUT', QUIZ_API)[0]!.body).toEqual({
      title: 'Quiz: Greetings',
      passingPercent: 70,
      maxAttempts: 2,
      isPublished: true,
      questions: [
        {
          prompt: 'Say hello',
          type: 'SINGLE',
          points: 1,
          options: [
            { text: 'Hello', isCorrect: true },
            { text: 'Bye', isCorrect: false },
          ],
        },
      ],
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a quiz' })).toBeNull());
  });

  it('keeps ids when editing and explains a refused save (409 HAS_ATTEMPTS)', async () => {
    const api = curriculumApi(true, {
      [`GET ${QUIZ_API}`]: { body: { data: adminQuiz({ attemptCount: 3 }) } },
      [`PUT ${QUIZ_API}`]: apiErrorResponse(
        409,
        'HAS_ATTEMPTS',
        'Students have answered questions you removed.',
      ),
    });
    renderRoute(`${COURSE_PATH}/curriculum`);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Quiz for lesson “Greetings”' }, { timeout: 5000 }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Edit quiz' });
    expect(
      await within(dialog).findByText(/Students have submitted 3 attempts/),
    ).toBeInTheDocument();
    await userEvent.selectOptions(
      within(dialog).getByLabelText('Question 1 answer type'),
      'MULTIPLE',
    );
    await userEvent.click(within(dialog).getByLabelText('Question 1 option 2 is correct'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save quiz' }));

    expect(
      await within(dialog).findByText('Students have already answered this quiz'),
    ).toBeInTheDocument();
    expect(api.callsTo('PUT', QUIZ_API)[0]!.body).toEqual({
      title: 'Greetings check',
      passingPercent: 60,
      maxAttempts: null,
      isPublished: true,
      questions: [
        {
          id: QUIZ_IDS.question,
          prompt: 'How do you greet in the morning?',
          type: 'MULTIPLE',
          points: 1,
          options: [
            { id: QUIZ_IDS.right, text: 'Good morning', isCorrect: true },
            { id: QUIZ_IDS.wrong, text: 'Good night', isCorrect: true },
          ],
        },
      ],
    });
  });
});

const LESSON_PATH = '/learn/course-1/lessons/lesson-2';
const ATTEMPTS = '/learn/lessons/lesson-2/quiz/attempts';

function playerApi(extra: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    ...signedInAs(STUDENT),
    ...featureSite(true),
    'GET /learn/lessons/lesson-2': { body: { data: textLesson({ hasQuiz: true }) } },
    'GET /learn/courses/course-1': { body: { data: learnCourse() } },
    'GET /learn/lessons/lesson-2/quiz': { body: { data: studentQuiz() } },
    [`GET ${ATTEMPTS}`]: { body: { data: [] } },
    ...extra,
  });
}

describe('lesson quiz (student)', () => {
  it('submits the chosen answers and a pass completes the lesson', async () => {
    const api = playerApi({ [`POST ${ATTEMPTS}`]: { status: 201, body: { data: quizResult() } } });
    renderRoute(LESSON_PATH);

    const quiz = await screen.findByRole('region', { name: 'Notes check' }, { timeout: 5000 });
    expect(quiz).toHaveTextContent('2 questions · pass mark 50% · 0 of 3 attempts used');
    const nav = await screen.findByRole('navigation', { name: 'Course content' });
    expect(screen.getByRole('button', { name: 'Mark complete' })).toBeInTheDocument();

    await userEvent.click(within(quiz).getByRole('button', { name: 'Start quiz' }));
    expect(within(quiz).getByText(/2 questions unanswered/)).toBeInTheDocument();
    await userEvent.click(within(quiz).getByRole('radio', { name: 'Good night' }));
    await userEvent.click(within(quiz).getByRole('radio', { name: 'Good morning' }));
    await userEvent.click(within(quiz).getByRole('checkbox', { name: 'Please' }));
    await userEvent.click(within(quiz).getByRole('checkbox', { name: 'Go away' }));
    await userEvent.click(within(quiz).getByRole('checkbox', { name: 'Thank you' }));
    await userEvent.click(within(quiz).getByRole('checkbox', { name: 'Go away' }));
    expect(within(quiz).queryByText(/unanswered/)).toBeNull();
    await userEvent.click(within(quiz).getByRole('button', { name: 'Submit answers' }));

    expect(await within(quiz).findByText('You passed with 100%')).toBeInTheDocument();
    expect(quiz).toHaveTextContent('2 of 2 questions right. This lesson is now complete.');
    expect(api.callsTo('POST', ATTEMPTS)[0]!.body).toEqual({
      answers: [
        { questionId: 'q-1', optionIds: ['o-1'] },
        { questionId: 'q-2', optionIds: ['o-3', 'o-4'] },
      ],
    });
    expect(await screen.findByText('Quiz passed')).toBeInTheDocument();
    // The pass is applied to the sidebar and the lesson's own completion state.
    await waitFor(() => expect(within(nav).getByText(/100% complete/)).toBeInTheDocument());
    expect(
      within(nav).getByRole('link', { name: /Course notes \(completed\)/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark complete' })).toBeNull();
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });

  it('shows a failed attempt with per-question results and allows a retry', async () => {
    const api = playerApi({
      [`POST ${ATTEMPTS}`]: {
        status: 201,
        body: {
          data: quizResult({
            scorePercent: 0,
            passed: false,
            lessonCompleted: false,
            courseProgressPercent: 0,
            questions: [
              { questionId: 'q-1', correct: false },
              { questionId: 'q-2', correct: false },
            ],
          }),
        },
      },
    });
    renderRoute(LESSON_PATH);

    const quiz = await screen.findByRole('region', { name: 'Notes check' }, { timeout: 5000 });
    await userEvent.click(within(quiz).getByRole('button', { name: 'Start quiz' }));
    await userEvent.click(within(quiz).getByRole('radio', { name: 'Good night' }));
    expect(within(quiz).getByText(/1 question unanswered/)).toBeInTheDocument();
    await userEvent.click(within(quiz).getByRole('button', { name: 'Submit answers' }));

    expect(
      await within(quiz).findByText('You scored 0% — 50% is needed to pass'),
    ).toBeInTheDocument();
    expect(quiz).toHaveTextContent('0 of 2 questions right. 2 attempts left.');
    const answers = within(quiz).getByRole('list', { name: 'Your answers' });
    expect(within(answers).getAllByText('Incorrect')).toHaveLength(2);
    expect(api.callsTo('POST', ATTEMPTS)[0]!.body).toEqual({
      answers: [{ questionId: 'q-1', optionIds: ['o-2'] }],
    });
    expect(screen.queryByText('Quiz passed')).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark complete' })).toBeInTheDocument();

    await userEvent.click(within(quiz).getByRole('button', { name: 'Try again' }));
    expect(within(quiz).getByRole('button', { name: 'Submit answers' })).toBeInTheDocument();
  });

  it('shows the attempt history and no start button once every attempt is used', async () => {
    playerApi({
      'GET /learn/lessons/lesson-2/quiz': {
        body: {
          data: studentQuiz({ attemptsUsed: 3, attemptsRemaining: 0, bestScorePercent: 40 }),
        },
      },
      [`GET ${ATTEMPTS}`]: {
        body: {
          data: [
            {
              id: 'attempt-3',
              attemptNumber: 3,
              scorePercent: 40,
              passed: false,
              submittedAt: '2026-11-01T09:00:00.000Z',
            },
          ],
        },
      },
    });
    renderRoute(LESSON_PATH);

    const quiz = await screen.findByRole('region', { name: 'Notes check' }, { timeout: 5000 });
    expect(quiz).toHaveTextContent('3 of 3 attempts used · best score 40%');
    expect(
      within(quiz).getByText('You have used all 3 attempts for this quiz.'),
    ).toBeInTheDocument();
    expect(within(quiz).queryByRole('button', { name: /quiz/ })).toBeNull();
    const history = await within(quiz).findByRole('region', { name: 'Your attempts' });
    expect(history).toHaveTextContent('Attempt 3');
    expect(history).toHaveTextContent('Not passed');
  });
});
