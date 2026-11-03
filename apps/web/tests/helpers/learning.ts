import type {
  AdminLessonResource,
  CourseAccessResponse,
  DashboardResponse,
  LearnCourse,
  LearnLesson,
  MyCourse,
  MyOrder,
  SupportTicketDetail,
} from '@avp/shared';

// Fixtures shaped exactly like the shared learning / account schemas.

const NOW = '2026-10-26T09:00:00.000Z';

export function courseAccess(overrides: Partial<CourseAccessResponse> = {}): CourseAccessResponse {
  return { enrolled: false, status: null, expiresAt: null, canRepurchase: true, ...overrides };
}

const ENROLLMENT = {
  id: 'enr-1',
  courseId: 'course-1',
  source: 'FREE',
  status: 'ACTIVE',
  enrolledAt: NOW,
  expiresAt: null,
} as const;

export function learnCourse(overrides: Partial<LearnCourse> = {}): LearnCourse {
  return {
    course: {
      id: 'course-1',
      slug: 'spoken-english',
      title: 'Spoken English',
      status: 'PUBLISHED',
      thumbnailUrl: null,
      thumbnailSrcSet: null,
      subtitle: null,
    },
    preview: false,
    enrollment: ENROLLMENT,
    progressPercent: 0,
    completedLessons: 0,
    totalLessons: 2,
    resumeLessonId: 'lesson-2',
    sections: [
      {
        id: 'section-1',
        title: 'Getting started',
        lessons: [
          {
            id: 'lesson-1',
            title: 'Welcome',
            type: 'VIDEO',
            durationSeconds: 600,
            isPreview: true,
            resourceCount: 1,
            progress: null,
          },
          {
            id: 'lesson-2',
            title: 'Course notes',
            type: 'TEXT',
            durationSeconds: null,
            isPreview: false,
            resourceCount: 0,
            progress: null,
          },
        ],
      },
    ],
    ...overrides,
  };
}

export function learnLesson(overrides: Partial<LearnLesson> = {}): LearnLesson {
  return {
    id: 'lesson-1',
    courseId: 'course-1',
    sectionId: 'section-1',
    sectionTitle: 'Getting started',
    title: 'Welcome',
    type: 'VIDEO',
    descriptionHtml: '<p>Say <strong>hello</strong>.</p>',
    durationSeconds: 600,
    isPreview: true,
    resources: [
      {
        id: 'res-1',
        title: 'Worksheet',
        kind: 'PDF',
        filename: 'worksheet.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
      },
    ],
    prevLessonId: null,
    nextLessonId: 'lesson-2',
    progress: null,
    ...overrides,
  };
}

export const textLesson = (overrides: Partial<LearnLesson> = {}) =>
  learnLesson({
    id: 'lesson-2',
    title: 'Course notes',
    type: 'TEXT',
    durationSeconds: null,
    isPreview: false,
    resources: [],
    prevLessonId: 'lesson-1',
    nextLessonId: null,
    ...overrides,
  });

export function myCourse(overrides: Partial<MyCourse> = {}): MyCourse {
  return {
    course: {
      id: 'course-1',
      slug: 'spoken-english',
      title: 'Spoken English',
      status: 'PUBLISHED',
      thumbnailUrl: null,
      thumbnailSrcSet: null,
    },
    enrollment: ENROLLMENT,
    canAccess: true,
    canRepurchase: false,
    progressPercent: 40,
    completedLessons: 2,
    totalLessons: 5,
    lastLesson: { id: 'lesson-3', title: 'Greetings', lastWatchedAt: NOW },
    ...overrides,
  };
}

export function myOrder(overrides: Partial<MyOrder> = {}): MyOrder {
  return {
    id: 'order-1',
    orderNumber: 'AVP-1001',
    status: 'PAID',
    subtotalPaise: 499900,
    discountPaise: 0,
    totalPaise: 499900,
    currency: 'INR',
    createdAt: NOW,
    paidAt: NOW,
    items: [
      {
        courseId: 'course-1',
        courseTitle: 'Spoken English',
        unitPricePaise: 499900,
        discountPaise: 0,
        finalPricePaise: 499900,
      },
    ],
    ...overrides,
  };
}

export function dashboard(overrides: Partial<DashboardResponse> = {}): DashboardResponse {
  return {
    counts: { activeCourses: 2, completedCourses: 1, inProgressCourses: 1, openTickets: 3 },
    continueLearning: {
      courseId: 'course-1',
      courseSlug: 'spoken-english',
      courseTitle: 'Spoken English',
      lessonId: 'lesson-3',
      lessonTitle: 'Greetings',
      positionSeconds: 75,
      progressPercent: 40,
    },
    recentLessons: [
      {
        lessonId: 'lesson-3',
        lessonTitle: 'Greetings',
        courseId: 'course-1',
        courseTitle: 'Spoken English',
        positionSeconds: 75,
        completed: false,
        lastWatchedAt: NOW,
      },
    ],
    recentPurchases: [myOrder()],
    ...overrides,
  };
}

export function ticket(overrides: Partial<SupportTicketDetail> = {}): SupportTicketDetail {
  return {
    id: 'ticket-1',
    subject: 'Video will not play',
    category: 'TECHNICAL',
    status: 'OPEN',
    messageCount: 1,
    createdAt: NOW,
    updatedAt: NOW,
    messages: [
      { id: 'msg-1', body: 'The first lesson shows an error.', fromSupport: false, createdAt: NOW },
    ],
    ...overrides,
  };
}

export function lessonResource(overrides: Partial<AdminLessonResource> = {}): AdminLessonResource {
  return {
    id: 'res-1',
    lessonId: 'lesson-2',
    title: 'Worksheet',
    kind: 'PDF',
    filename: 'worksheet.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    isDownloadable: true,
    position: 0,
    createdAt: NOW,
    ...overrides,
  };
}
