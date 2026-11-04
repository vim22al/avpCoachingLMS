import type {
  AdminAuditLog,
  AdminOverview,
  AdminPage,
  AdminSettings,
  AdminSite,
  AdminStudentDetail,
  AdminStudentListItem,
  AdminTestimonial,
  AdminTicketDetail,
  PublicSite,
} from '@avp/shared';
import { SETTINGS_DEFAULTS, SITE_DEFAULTS } from '@avp/shared';
import { adminOrderItem } from './payments';

// Fixtures shaped exactly like the Phase 9 admin and site response schemas.

const NOW = '2026-11-01T09:00:00.000Z';

export function overview(overrides: Partial<AdminOverview> = {}): AdminOverview {
  return {
    range: {
      from: '2026-10-02T18:30:00.000Z',
      to: '2026-11-01T18:30:00.000Z',
      timeZone: 'Asia/Kolkata',
    },
    currency: 'INR',
    sales: {
      orderValuePaise: 1200000,
      ordersCreated: 4,
      grossSalesPaise: 999800,
      capturedPayments: 2,
      refundsPaise: 49900,
      refundsProcessed: 1,
      netCollectedPaise: 949900,
      discountsGivenPaise: 10000,
      settlementPaise: null,
    },
    orders: { paidOrders: 2, freeOrders: 1, failedPayments: 3, checkoutConversionPercent: 66.7 },
    enrollments: { newEnrollments: 5, bySource: { PURCHASE: 2, FREE: 2, MANUAL: 1 } },
    students: { newStudents: 7, activeLearners: 4, totalStudents: 40, suspendedStudents: 1 },
    notComputed: ['settlement'],
    paidWithoutEnrollment: { count: 0, orders: [] },
    recentOrders: [adminOrderItem()],
    recentSignups: [
      {
        id: 'user-2',
        name: 'Meera Shah',
        email: 'meera@example.com',
        emailVerified: false,
        createdAt: NOW,
      },
    ],
    ...overrides,
  };
}

export function studentItem(overrides: Partial<AdminStudentListItem> = {}): AdminStudentListItem {
  return {
    id: 'user-student',
    name: 'Asha Student',
    email: 'asha@example.com',
    status: 'ACTIVE',
    emailVerified: true,
    createdAt: NOW,
    lastLoginAt: NOW,
    enrollmentCount: 2,
    activeEnrollmentCount: 1,
    ...overrides,
  };
}

export function studentDetail(overrides: Partial<AdminStudentDetail> = {}): AdminStudentDetail {
  return {
    ...studentItem(),
    phone: null,
    enrollments: [
      {
        id: 'enr-1',
        course: { id: 'course-1', title: 'Spoken English', slug: 'spoken-english' },
        source: 'PURCHASE',
        status: 'ACTIVE',
        enrolledAt: NOW,
        expiresAt: null,
        revokedAt: null,
        completedLessons: 3,
        totalLessons: 12,
        progressPercent: 25,
      },
    ],
    orders: { total: 0, recent: [] },
    sessions: [
      {
        id: 'sess-1',
        deviceLabel: 'Chrome on Android',
        ipApprox: '203.0.113.0/24',
        createdAt: NOW,
        lastSeenAt: NOW,
      },
    ],
    devices: [
      {
        id: 'dev-1',
        label: 'Chrome on Android',
        firstSeenAt: NOW,
        lastSeenAt: NOW,
        activeSessions: 1,
      },
    ],
    supportTickets: { total: 1, open: 0 },
    ...overrides,
  };
}

export function adminSite(overrides: Partial<AdminSite> = {}): AdminSite {
  return {
    content: SITE_DEFAULTS,
    images: { heroImageUrl: null, ogImageUrl: null },
    featuredCourses: [],
    updatedAt: {
      brand: null,
      hero: null,
      benefits: null,
      howItWorks: null,
      faqs: null,
      footer: null,
      contact: null,
      social: null,
      seo: null,
    },
    ...overrides,
  };
}

export function publicSite(overrides: Partial<PublicSite> = {}): PublicSite {
  return {
    brand: { name: 'Sunrise Academy', tagline: 'Skills for life' },
    hero: {
      title: 'Grow your career with Sunrise',
      description: 'Short practical courses.',
      imageAlt: '',
      ctaLabel: 'See the courses',
      ctaHref: '/courses',
      imageUrl: null,
      imageSrcSet: null,
    },
    benefits: [{ title: 'Learn anywhere', description: 'Phone or laptop.' }],
    howItWorks: [{ title: 'Pick a course', description: '' }],
    faqs: [{ question: 'Do I get lifetime access?', answer: 'Yes, for most courses.' }],
    footer: { text: 'Made in Pune', links: [] },
    contact: { email: 'hello@sunrise.example', phone: '', address: '', hours: '' },
    social: [{ platform: 'youtube', url: 'https://youtube.com/@sunrise' }],
    seo: { defaultTitle: '', titleSuffix: '', defaultDescription: '', ogImageUrl: null },
    featuredCourseIds: [],
    ...overrides,
  };
}

export function adminPage(overrides: Partial<AdminPage> = {}): AdminPage {
  return {
    id: 'page-1',
    slug: 'about',
    title: 'About us',
    bodyHtml: '<p>We teach.</p>',
    seoTitle: null,
    seoDescription: null,
    isPublished: false,
    updatedBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function adminTestimonial(overrides: Partial<AdminTestimonial> = {}): AdminTestimonial {
  return {
    id: 'tst-1',
    authorName: 'Ravi',
    authorTitle: null,
    quote: 'Great course.',
    avatarKey: null,
    avatarUrl: null,
    rating: 5,
    course: null,
    isPublished: true,
    position: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function adminTicket(overrides: Partial<AdminTicketDetail> = {}): AdminTicketDetail {
  return {
    id: 'tkt-1',
    subject: 'Cannot open lesson 3',
    category: 'ACCESS',
    status: 'OPEN',
    name: 'Asha Student',
    email: 'asha@example.com',
    user: { id: 'user-student', name: 'Asha Student', email: 'asha@example.com' },
    messageCount: 1,
    createdAt: NOW,
    updatedAt: NOW,
    messages: [
      {
        id: 'msg-1',
        body: 'The video does not load.',
        fromSupport: false,
        author: { id: 'user-student', name: 'Asha Student' },
        createdAt: NOW,
      },
    ],
    ...overrides,
  };
}

export function auditLog(overrides: Partial<AdminAuditLog> = {}): AdminAuditLog {
  return {
    id: 'log-1',
    action: 'user.suspend',
    entityType: 'User',
    entityId: 'user-student',
    actor: { id: 'user-admin', name: 'Ravi Admin', email: 'ravi@example.com' },
    metadata: { reason: 'Sharing account', token: '[REDACTED]' },
    ipAddress: '203.0.113.9',
    requestId: 'req-1',
    createdAt: NOW,
    ...overrides,
  };
}

export function settings(overrides: Partial<AdminSettings> = {}): AdminSettings {
  return { ...SETTINGS_DEFAULTS, ...overrides };
}
