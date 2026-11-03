import { describe, expect, it } from 'vitest';
import { AnswerError, gradeQuiz, type GradableQuestion } from './quiz-grading.js';

const single: GradableQuestion = {
  id: 'q1',
  type: 'SINGLE',
  points: 1,
  options: [
    { id: 'a', isCorrect: true },
    { id: 'b', isCorrect: false },
  ],
};
const multi: GradableQuestion = {
  id: 'q2',
  type: 'MULTIPLE',
  points: 3,
  options: [
    { id: 'c', isCorrect: true },
    { id: 'd', isCorrect: true },
    { id: 'e', isCorrect: false },
  ],
};

describe('gradeQuiz', () => {
  it('scores a single-choice question', () => {
    const right = gradeQuiz([single], [{ questionId: 'q1', optionIds: ['a'] }], 100);
    expect(right).toMatchObject({ scorePercent: 100, passed: true });
    const wrong = gradeQuiz([single], [{ questionId: 'q1', optionIds: ['b'] }], 1);
    expect(wrong).toMatchObject({ scorePercent: 0, passed: false });
  });

  it('needs exactly the correct set on a multiple-choice question', () => {
    const exact = gradeQuiz([multi], [{ questionId: 'q2', optionIds: ['d', 'c'] }], 100);
    expect(exact.passed).toBe(true);
    const partial = gradeQuiz([multi], [{ questionId: 'q2', optionIds: ['c'] }], 1);
    expect(partial.scorePercent).toBe(0);
    const extra = gradeQuiz([multi], [{ questionId: 'q2', optionIds: ['c', 'd', 'e'] }], 1);
    expect(extra.scorePercent).toBe(0);
  });

  it('weights by points, floors the percent and compares the threshold exactly', () => {
    // 1 of 4 points = 25 %.
    const answers = [{ questionId: 'q1', optionIds: ['a'] }];
    expect(gradeQuiz([single, multi], answers, 25)).toMatchObject({
      earnedPoints: 1,
      totalPoints: 4,
      scorePercent: 25,
      passed: true,
    });
    expect(gradeQuiz([single, multi], answers, 26).passed).toBe(false);
    // 2 of 3 = 66.67 % → 66 shown, but passes a 66 % threshold and fails 67 %.
    const three: GradableQuestion[] = ['x', 'y', 'z'].map((id) => ({
      ...single,
      id,
      options: [
        { id: `${id}1`, isCorrect: true },
        { id: `${id}2`, isCorrect: false },
      ],
    }));
    const two = [
      { questionId: 'x', optionIds: ['x1'] },
      { questionId: 'y', optionIds: ['y1'] },
    ];
    expect(gradeQuiz(three, two, 66)).toMatchObject({ scorePercent: 66, passed: true });
    expect(gradeQuiz(three, two, 67).passed).toBe(false);
  });

  it('counts unanswered questions as wrong', () => {
    expect(gradeQuiz([single, multi], [], 1)).toMatchObject({ scorePercent: 0, passed: false });
  });

  it.each([
    [[{ questionId: 'nope', optionIds: ['a'] }], 'Unknown question'],
    [[{ questionId: 'q1', optionIds: ['c'] }], 'Unknown option for this question'],
    [[{ questionId: 'q1', optionIds: ['a', 'b'] }], 'Choose exactly one option'],
    [[{ questionId: 'q2', optionIds: ['c', 'c'] }], 'Option chosen twice'],
    [
      [
        { questionId: 'q1', optionIds: ['a'] },
        { questionId: 'q1', optionIds: ['b'] },
      ],
      'Question answered twice',
    ],
  ])('rejects invalid answers (%#)', (answers, message) => {
    expect(() => gradeQuiz([single, multi], answers, 50)).toThrow(AnswerError);
    expect(() => gradeQuiz([single, multi], answers, 50)).toThrow(message);
  });
});
