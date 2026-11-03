import { describe, expect, it } from 'vitest';
import { certificateNumberSchema } from './certificates.js';
import { createAnnouncementRequestSchema } from './notifications.js';
import { submitQuizAttemptRequestSchema, upsertQuizRequestSchema } from './quizzes.js';
import { courseReportQuerySchema, reportQuerySchema } from './reports.js';

const option = (text: string, isCorrect: boolean) => ({ text, isCorrect });

describe('upsertQuizRequestSchema', () => {
  const base = { title: 'Check', passingPercent: 60 };

  it('applies defaults', () => {
    const parsed = upsertQuizRequestSchema.parse({
      ...base,
      questions: [{ prompt: 'Q', options: [option('a', true), option('b', false)] }],
    });
    expect(parsed).toMatchObject({ maxAttempts: null, isPublished: false });
    expect(parsed.questions[0]).toMatchObject({ type: 'SINGLE', points: 1 });
  });

  it('needs exactly one correct option on a single-choice question', () => {
    const two = { prompt: 'Q', options: [option('a', true), option('b', true)] };
    expect(upsertQuizRequestSchema.safeParse({ ...base, questions: [two] }).success).toBe(false);
    expect(
      upsertQuizRequestSchema.safeParse({ ...base, questions: [{ ...two, type: 'MULTIPLE' }] })
        .success,
    ).toBe(true);
  });

  it('needs a correct option, two options and a question before publishing', () => {
    const none = {
      prompt: 'Q',
      type: 'MULTIPLE',
      options: [option('a', false), option('b', false)],
    };
    expect(upsertQuizRequestSchema.safeParse({ ...base, questions: [none] }).success).toBe(false);
    const one = { prompt: 'Q', options: [option('a', true)] };
    expect(upsertQuizRequestSchema.safeParse({ ...base, questions: [one] }).success).toBe(false);
    expect(
      upsertQuizRequestSchema.safeParse({ ...base, isPublished: true, questions: [] }).success,
    ).toBe(false);
  });
});

describe('submitQuizAttemptRequestSchema', () => {
  it('needs ids and at least one option per answer', () => {
    const id = '0190a0b0-0000-7000-8000-000000000000';
    expect(
      submitQuizAttemptRequestSchema.safeParse({ answers: [{ questionId: id, optionIds: [id] }] })
        .success,
    ).toBe(true);
    expect(
      submitQuizAttemptRequestSchema.safeParse({ answers: [{ questionId: id, optionIds: [] }] })
        .success,
    ).toBe(false);
  });
});

describe('certificateNumberSchema', () => {
  it('accepts the format in any case and normalises it', () => {
    expect(certificateNumberSchema.parse('cert-7kq2-9xhm-4tpa-r3wz')).toBe(
      'CERT-7KQ2-9XHM-4TPA-R3WZ',
    );
  });
  it.each(['CERT-123', 'CERT-IIII-0000-0000-0000', 'x'.repeat(30)])('rejects %j', (value) => {
    expect(certificateNumberSchema.safeParse(value).success).toBe(false);
  });
});

describe('report queries', () => {
  it('defaults groupBy and sort', () => {
    expect(reportQuerySchema.parse({})).toEqual({ groupBy: 'day' });
    expect(courseReportQuerySchema.parse({})).toMatchObject({ sort: '-enrollments', page: 1 });
    expect(reportQuerySchema.safeParse({ groupBy: 'year' }).success).toBe(false);
  });
});

describe('createAnnouncementRequestSchema', () => {
  it('requires subject and body', () => {
    expect(
      createAnnouncementRequestSchema.safeParse({ subject: 'Hi', bodyHtml: 'x' }).success,
    ).toBe(false);
    expect(
      createAnnouncementRequestSchema.safeParse({ subject: 'Hello', bodyHtml: '<p>x</p>' }).success,
    ).toBe(true);
  });
});
