import { describe, expect, it } from 'vitest';
import {
  newPublishIssues,
  publishIssues,
  type PublishCheckCourse,
  type PublishCheckLesson,
} from './publish-rules.js';

const NOW = new Date('2026-10-26T00:00:00Z');
const COURSE: PublishCheckCourse = {
  title: 'Course',
  slug: 'course',
  shortDescription: 'Short',
  pricePaise: 0,
  salePricePaise: null,
  accessPolicy: 'LIFETIME',
  accessDays: null,
  accessEndsAt: null,
};
const LESSON: PublishCheckLesson = {
  isPublished: true,
  archivedAt: null,
  videoProvider: null,
  youtubeRiskAcknowledgedAt: null,
};

const paths = (course: Partial<PublishCheckCourse>, lessons: PublishCheckLesson[] = [LESSON]) =>
  publishIssues({ ...COURSE, ...course }, lessons, NOW).map((issue) => issue.path);

describe('publishIssues', () => {
  it('passes a complete course', () => {
    expect(paths({})).toEqual([]);
  });

  it('needs at least one published, live lesson', () => {
    expect(paths({}, [])).toEqual(['lessons']);
    expect(paths({}, [{ ...LESSON, isPublished: false }])).toEqual(['lessons']);
    expect(paths({}, [{ ...LESSON, archivedAt: NOW }])).toEqual(['lessons']);
  });

  it('checks text, price and access rules', () => {
    expect(paths({ title: ' ', shortDescription: '' })).toEqual(['title', 'shortDescription']);
    expect(paths({ pricePaise: 100, salePricePaise: 100 })).toEqual(['salePricePaise']);
    // Neither free nor chargeable (saved before the request schema refused it).
    expect(paths({ pricePaise: 50 })).toEqual(['pricePaise']);
    expect(paths({ pricePaise: 49_900, salePricePaise: 99 })).toEqual(['salePricePaise']);
    expect(paths({ pricePaise: 49_900, salePricePaise: 0 })).toEqual([]);
    expect(paths({ accessPolicy: 'DAYS_AFTER_ENROLLMENT' })).toEqual(['accessDays']);
    expect(paths({ accessPolicy: 'FIXED_DATE', accessEndsAt: NOW })).toEqual(['accessEndsAt']);
    expect(
      paths({ accessPolicy: 'FIXED_DATE', accessEndsAt: new Date(NOW.getTime() + 1000) }),
    ).toEqual([]);
  });

  it('requires the YouTube acknowledgement only for paid courses', () => {
    const youtube = { ...LESSON, videoProvider: 'YOUTUBE' as const };
    expect(paths({}, [youtube])).toEqual([]);
    expect(paths({ pricePaise: 100 }, [youtube])).toEqual(['lessons.youtubeRisk']);
    expect(paths({ pricePaise: 100, salePricePaise: 0 }, [youtube])).toEqual([]);
    expect(paths({ pricePaise: 100 }, [{ ...youtube, youtubeRiskAcknowledgedAt: NOW }])).toEqual(
      [],
    );
  });
});

describe('newPublishIssues', () => {
  const youtube = { ...LESSON, videoProvider: 'YOUTUBE' as const, youtubeRiskAcknowledgedAt: NOW };
  const paid = { ...COURSE, pricePaise: 100 };
  const paths = (...args: Parameters<typeof newPublishIssues>) =>
    newPublishIssues(...args).map((issue) => issue.path);

  it('does not blame an edit for a problem the course already had', () => {
    const expired = { ...COURSE, accessPolicy: 'FIXED_DATE' as const, accessEndsAt: NOW };
    const before = { course: expired, lessons: [LESSON] };
    expect(paths(before, { course: { ...expired, title: 'New' }, lessons: [LESSON] }, NOW)).toEqual(
      [],
    );
    // …unless the edit touched that rule's fields.
    expect(paths(before, before, NOW, ['accessEndsAt'])).toEqual(['accessEndsAt']);
    expect(
      paths(before, { course: { ...expired, shortDescription: '' }, lessons: [LESSON] }, NOW),
    ).toEqual(['shortDescription']);
  });

  it('reports more unconfirmed YouTube lessons than before', () => {
    const unconfirmed = { ...youtube, youtubeRiskAcknowledgedAt: null };
    const before = { course: paid, lessons: [unconfirmed] };
    expect(paths(before, before, NOW)).toEqual([]);
    expect(paths(before, { course: paid, lessons: [unconfirmed, unconfirmed] }, NOW)).toEqual([
      'lessons.youtubeRisk',
    ]);
    expect(
      paths({ course: paid, lessons: [youtube] }, { course: paid, lessons: [unconfirmed] }, NOW),
    ).toEqual(['lessons.youtubeRisk']);
    expect(
      paths(
        { course: COURSE, lessons: [unconfirmed] },
        { course: paid, lessons: [unconfirmed] },
        NOW,
      ),
    ).toEqual(['lessons.youtubeRisk']);
  });
});
