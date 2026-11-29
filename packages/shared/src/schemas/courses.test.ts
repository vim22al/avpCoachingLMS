import { describe, expect, it } from 'vitest';
import {
  adminCourseListQuerySchema,
  courseSlugSchema,
  createCourseRequestSchema,
  moveLessonRequestSchema,
  reorderSectionsRequestSchema,
  updateCourseRequestSchema,
  updateLessonRequestSchema,
} from './courses.js';

const ID_A = '0190a0b0-0000-7000-8000-000000000001';
const ID_B = '0190a0b0-0000-7000-8000-000000000002';

describe('courseSlugSchema', () => {
  it.each(['intro', 'intro-to-python', 'c99', 'INTRO-Course'])('accepts %s', (slug) => {
    expect(courseSlugSchema.safeParse(slug).success).toBe(true);
  });

  it.each(['a', '-intro', 'intro-', 'intro--x', 'intro x', 'intro/x', '../x', 'x'.repeat(161)])(
    'rejects %s',
    (slug) => {
      expect(courseSlugSchema.safeParse(slug).success).toBe(false);
    },
  );

  it('lowercases', () => {
    expect(courseSlugSchema.parse('INTRO-Course')).toBe('intro-course');
  });
});

describe('course bodies', () => {
  it('requires only a title on create and rejects unknown keys', () => {
    expect(createCourseRequestSchema.parse({ title: '  T  ' })).toEqual({ title: 'T' });
    expect(createCourseRequestSchema.safeParse({}).success).toBe(false);
    expect(createCourseRequestSchema.safeParse({ title: 'T', status: 'PUBLISHED' }).success).toBe(
      false,
    );
    expect(createCourseRequestSchema.safeParse({ title: 'T', thumbnailKey: 'x' }).success).toBe(
      false,
    );
  });

  it('checks money and the sale price when both are sent', () => {
    expect(updateCourseRequestSchema.safeParse({ pricePaise: 1.5 }).success).toBe(false);
    expect(updateCourseRequestSchema.safeParse({ pricePaise: -1 }).success).toBe(false);
    expect(
      updateCourseRequestSchema.safeParse({ pricePaise: 100, salePricePaise: 100 }).success,
    ).toBe(false);
    expect(
      updateCourseRequestSchema.safeParse({ pricePaise: 200, salePricePaise: 199 }).success,
    ).toBe(true);
    expect(updateCourseRequestSchema.safeParse({}).success).toBe(false);
  });

  it('takes prices of 0 (free) or at least ₹1, which the gateway can charge', () => {
    for (const ok of [0, 100, 49_900]) {
      expect(updateCourseRequestSchema.safeParse({ pricePaise: ok }).success, `${ok}`).toBe(true);
    }
    for (const bad of [1, 50, 99]) {
      expect(updateCourseRequestSchema.safeParse({ pricePaise: bad }).success, `${bad}`).toBe(
        false,
      );
      expect(
        updateCourseRequestSchema.safeParse({ pricePaise: 49_900, salePricePaise: bad }).success,
      ).toBe(false);
    }
    // A sale price of 0 makes the course free during the sale.
    expect(
      updateCourseRequestSchema.safeParse({ pricePaise: 49_900, salePricePaise: 0 }).success,
    ).toBe(true);
  });

  it('turns empty optional text into null', () => {
    expect(updateCourseRequestSchema.parse({ subtitle: '  ', seoTitle: null })).toEqual({
      subtitle: null,
      seoTitle: null,
    });
  });

  it('rejects duplicate ids in reorder lists', () => {
    expect(reorderSectionsRequestSchema.safeParse({ sectionIds: [ID_A, ID_B] }).success).toBe(true);
    expect(reorderSectionsRequestSchema.safeParse({ sectionIds: [ID_A, ID_A] }).success).toBe(
      false,
    );
    expect(reorderSectionsRequestSchema.safeParse({ sectionIds: ['x'] }).success).toBe(false);
  });

  it('validates lesson updates and moves', () => {
    expect(updateLessonRequestSchema.safeParse({ acknowledgeYoutubeRisk: false }).success).toBe(
      false,
    );
    expect(updateLessonRequestSchema.safeParse({ courseId: ID_A }).success).toBe(false);
    expect(moveLessonRequestSchema.safeParse({ targetSectionId: ID_A, position: -1 }).success).toBe(
      false,
    );
  });

  it('applies list query defaults and the sort allow-list', () => {
    expect(adminCourseListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
      sort: '-updatedAt',
    });
    expect(adminCourseListQuerySchema.safeParse({ sort: 'passwordHash' }).success).toBe(false);
  });
});
