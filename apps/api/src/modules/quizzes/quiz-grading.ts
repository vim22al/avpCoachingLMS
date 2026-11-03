// Pure quiz grading (docs: packages/shared/src/schemas/quizzes.ts), kept free of I/O so it is
// unit-tested directly.

export interface GradableQuestion {
  id: string;
  type: 'SINGLE' | 'MULTIPLE';
  points: number;
  options: { id: string; isCorrect: boolean }[];
}

export interface GradeResult {
  earnedPoints: number;
  totalPoints: number;
  /** floor(earned × 100 ÷ total); 0 for a quiz without points. */
  scorePercent: number;
  passed: boolean;
  questions: {
    questionId: string;
    correct: boolean;
    chosen: { id: string; isCorrect: boolean }[];
  }[];
}

export class AnswerError extends Error {
  constructor(
    readonly path: string,
    message: string,
  ) {
    super(message);
    this.name = 'AnswerError';
  }
}

/**
 * Grades answers against the questions. Throws AnswerError for an answer to a question that is
 * not in the quiz, an option of another question, a repeated question or option, or more than
 * one option on a SINGLE question. A question scores its points only when the chosen options are
 * exactly its correct options. Passed when earned × 100 ≥ passingPercent × total (no rounding).
 */
export function gradeQuiz(
  questions: readonly GradableQuestion[],
  answers: readonly { questionId: string; optionIds: readonly string[] }[],
  passingPercent: number,
): GradeResult {
  const byId = new Map(questions.map((question) => [question.id, question]));
  const chosenByQuestion = new Map<string, Set<string>>();
  answers.forEach((answer, index) => {
    const question = byId.get(answer.questionId);
    if (!question) throw new AnswerError(`answers.${index}.questionId`, 'Unknown question');
    if (chosenByQuestion.has(answer.questionId)) {
      throw new AnswerError(`answers.${index}.questionId`, 'Question answered twice');
    }
    const optionIds = new Set(question.options.map((option) => option.id));
    const chosen = new Set<string>();
    for (const optionId of answer.optionIds) {
      if (!optionIds.has(optionId)) {
        throw new AnswerError(`answers.${index}.optionIds`, 'Unknown option for this question');
      }
      if (chosen.has(optionId)) {
        throw new AnswerError(`answers.${index}.optionIds`, 'Option chosen twice');
      }
      chosen.add(optionId);
    }
    if (question.type === 'SINGLE' && chosen.size !== 1) {
      throw new AnswerError(`answers.${index}.optionIds`, 'Choose exactly one option');
    }
    chosenByQuestion.set(answer.questionId, chosen);
  });

  let earnedPoints = 0;
  let totalPoints = 0;
  const results = questions.map((question) => {
    totalPoints += question.points;
    const chosen = chosenByQuestion.get(question.id) ?? new Set<string>();
    const correctIds = question.options.filter((option) => option.isCorrect);
    const correct =
      chosen.size > 0 &&
      chosen.size === correctIds.length &&
      correctIds.every((option) => chosen.has(option.id));
    if (correct) earnedPoints += question.points;
    return {
      questionId: question.id,
      correct,
      chosen: question.options
        .filter((option) => chosen.has(option.id))
        .map((option) => ({ id: option.id, isCorrect: option.isCorrect })),
    };
  });
  const scorePercent = totalPoints === 0 ? 0 : Math.floor((earnedPoints * 100) / totalPoints);
  return {
    earnedPoints,
    totalPoints,
    scorePercent,
    passed: totalPoints > 0 && earnedPoints * 100 >= passingPercent * totalPoints,
    questions: results,
  };
}
