import type {
  AdminCategory,
  AdminCourseDetail,
  AdminLesson,
  AdminSection,
  PaginatedResponse,
  PublicCourseCard,
  PublicCourseDetail,
} from '@avp/shared';

// Fixtures shaped exactly like the shared response schemas.

const NOW = '2026-10-26T09:00:00.000Z';

export function paginated<T>(
  data: T[],
  meta: Partial<PaginatedResponse<T>['meta']> = {},
): PaginatedResponse<T> {
  return {
    data,
    meta: { page: 1, pageSize: 12, total: data.length, totalPages: 1, ...meta },
  };
}

export function courseCard(overrides: Partial<PublicCourseCard> = {}): PublicCourseCard {
  return {
    id: 'course-1',
    slug: 'spoken-english',
    title: 'Spoken English',
    shortDescription: 'Speak with confidence.',
    thumbnailUrl: '/api/v1/media/thumbnails/course-1/abc-640.webp',
    thumbnailSrcSet:
      '/api/v1/media/thumbnails/course-1/abc-320.webp 320w, /api/v1/media/thumbnails/course-1/abc-640.webp 640w',
    pricePaise: 499900,
    salePricePaise: 299900,
    currency: 'INR',
    lessonCount: 12,
    totalDurationSeconds: 4500,
    categories: [{ id: 'cat-1', name: 'Languages', slug: 'languages' }],
    ...overrides,
  };
}

export function courseDetail(overrides: Partial<PublicCourseDetail> = {}): PublicCourseDetail {
  return {
    ...courseCard(),
    subtitle: 'From basics to fluency',
    descriptionHtml: '<p>A <strong>practical</strong> course.</p>',
    learningOutcomes: ['Hold a conversation'],
    requirements: ['A phone or laptop'],
    targetAudience: ['Beginners'],
    faqs: [{ question: 'Is there a certificate?', answer: 'Yes, on completion.' }],
    seoTitle: null,
    seoDescription: null,
    accessPolicy: 'LIFETIME',
    accessDays: null,
    accessEndsAt: null,
    publishedAt: NOW,
    sections: [
      {
        id: 'section-1',
        title: 'Getting started',
        lessons: [
          { id: 'lesson-1', title: 'Welcome', type: 'VIDEO', durationSeconds: 95, isPreview: true },
          {
            id: 'lesson-2',
            title: 'Course notes',
            type: 'TEXT',
            durationSeconds: null,
            isPreview: false,
          },
        ],
      },
      {
        id: 'section-2',
        title: 'Everyday conversations',
        lessons: [
          {
            id: 'lesson-3',
            title: 'Greetings',
            type: 'VIDEO',
            durationSeconds: 600,
            isPreview: false,
          },
        ],
      },
    ],
    ...overrides,
  };
}

export function adminLesson(overrides: Partial<AdminLesson> = {}): AdminLesson {
  return {
    id: 'lesson-1',
    courseId: 'course-1',
    sectionId: 'section-1',
    title: 'Welcome',
    type: 'VIDEO',
    position: 0,
    isPreview: false,
    isPublished: true,
    descriptionHtml: null,
    durationSeconds: null,
    video: null,
    youtubeRiskAcknowledgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function adminSection(overrides: Partial<AdminSection> = {}): AdminSection {
  return {
    id: 'section-1',
    courseId: 'course-1',
    title: 'Getting started',
    position: 0,
    lessons: [],
    ...overrides,
  };
}

export function adminCourse(overrides: Partial<AdminCourseDetail> = {}): AdminCourseDetail {
  return {
    id: 'course-1',
    slug: 'spoken-english',
    title: 'Spoken English',
    status: 'DRAFT',
    visibility: 'PUBLIC',
    thumbnailUrl: null,
    thumbnailSrcSet: null,
    pricePaise: 499900,
    salePricePaise: null,
    currency: 'INR',
    lessonCount: 0,
    sectionCount: 0,
    categories: [],
    publishedAt: null,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    subtitle: null,
    shortDescription: 'Speak with confidence.',
    descriptionHtml: '',
    accessPolicy: 'LIFETIME',
    accessDays: null,
    accessEndsAt: null,
    allowRepurchase: false,
    learningOutcomes: [],
    requirements: [],
    targetAudience: [],
    faqs: [],
    seoTitle: null,
    seoDescription: null,
    totalDurationSeconds: 0,
    publishIssues: [],
    sections: [],
    ...overrides,
  };
}

export function adminCategory(overrides: Partial<AdminCategory> = {}): AdminCategory {
  return {
    id: 'cat-1',
    name: 'Languages',
    slug: 'languages',
    position: 0,
    courseCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}
