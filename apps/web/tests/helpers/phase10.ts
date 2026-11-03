import type {
  AdminAnnouncement,
  AdminCertificate,
  AdminQuiz,
  CertificateDetail,
  CertificateVerification,
  CompletionReport,
  CourseReport,
  CourseReportRow,
  MyCertificate,
  QuizAttemptResult,
  RevenueReport,
  StudentQuiz,
} from '@avp/shared';

// Fixtures shaped exactly like the Phase 10 reports, announcements, quiz and certificate schemas.

const NOW = '2026-11-01T09:00:00.000Z';

/** Saved quiz questions and options carry UUIDs (the PUT body is checked against idSchema). */
export const QUIZ_IDS = {
  question: '6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7',
  right: '7a2b3c4d-5e6f-4a71-8b82-a3c4d5e6f708',
  wrong: '8b3c4d5e-6f70-4b82-9c93-b4d5e6f70819',
};

export const CERT_NUMBER = 'CERT-ABCD-EFGH-JKMN-PQRS';

const RANGE = {
  from: '2026-09-30T18:30:00.000Z',
  to: '2026-10-07T18:30:00.000Z',
  timeZone: 'Asia/Kolkata' as const,
};

const revenueFigures = {
  grossSalesPaise: 0,
  capturedPayments: 0,
  refundsPaise: 0,
  refundsProcessed: 0,
  netCollectedPaise: 0,
  discountsGivenPaise: 0,
  paidOrders: 0,
};

export function revenueReport(overrides: Partial<RevenueReport> = {}): RevenueReport {
  return {
    range: { ...RANGE, groupBy: 'day' },
    currency: 'INR',
    rows: [
      {
        period: '2026-10-01',
        from: '2026-09-30T18:30:00.000Z',
        to: '2026-10-01T18:30:00.000Z',
        ...revenueFigures,
        grossSalesPaise: 499900,
        capturedPayments: 1,
        netCollectedPaise: 499900,
        paidOrders: 1,
      },
      {
        period: '2026-10-02',
        from: '2026-10-01T18:30:00.000Z',
        to: '2026-10-02T18:30:00.000Z',
        ...revenueFigures,
        grossSalesPaise: 299900,
        capturedPayments: 1,
        refundsPaise: 100000,
        refundsProcessed: 1,
        netCollectedPaise: 199900,
        paidOrders: 1,
      },
    ],
    totals: {
      grossSalesPaise: 799800,
      capturedPayments: 2,
      refundsPaise: 100000,
      refundsProcessed: 1,
      netCollectedPaise: 699800,
      discountsGivenPaise: 0,
      paidOrders: 2,
    },
    ...overrides,
  };
}

export function courseReportRow(overrides: Partial<CourseReportRow> = {}): CourseReportRow {
  return {
    course: {
      id: 'course-1',
      title: 'Spoken English',
      slug: 'spoken-english',
      status: 'PUBLISHED',
    },
    learners: 4,
    completedLearners: 1,
    completionPercent: 25,
    averageProgressPercent: 40.5,
    enrollments: 4,
    salesPaise: 999800,
    refundsPaise: 0,
    netPaise: 999800,
    publishedLessons: 12,
    ...overrides,
  };
}

export function courseReport(rows: CourseReportRow[] = [courseReportRow()]): CourseReport {
  return {
    range: RANGE,
    currency: 'INR',
    data: rows,
    meta: { page: 1, pageSize: 20, total: rows.length, totalPages: 1 },
  };
}

export function completionReport(overrides: Partial<CompletionReport> = {}): CompletionReport {
  const { course, learners, completedLearners, completionPercent, averageProgressPercent } =
    courseReportRow();
  return {
    range: RANGE,
    data: [{ course, learners, completedLearners, completionPercent, averageProgressPercent }],
    meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    totals: { learners, completedLearners, completionPercent, averageProgressPercent },
    ...overrides,
  };
}

export function announcement(overrides: Partial<AdminAnnouncement> = {}): AdminAnnouncement {
  return {
    id: 'ann-1',
    subject: 'New course launched',
    bodyHtml: '<p>Hello!</p>',
    course: null,
    recipientCount: 1250,
    createdBy: { id: 'user-admin', name: 'Ravi Admin' },
    createdAt: NOW,
    delivery: { queued: 0, sent: 1248, failed: 2 },
    ...overrides,
  };
}

export function adminQuiz(overrides: Partial<AdminQuiz> = {}): AdminQuiz {
  return {
    id: 'quiz-1',
    lessonId: 'lesson-1',
    title: 'Greetings check',
    passingPercent: 60,
    maxAttempts: null,
    isPublished: true,
    questions: [
      {
        id: QUIZ_IDS.question,
        prompt: 'How do you greet in the morning?',
        type: 'SINGLE',
        points: 1,
        options: [
          { id: QUIZ_IDS.right, text: 'Good morning', isCorrect: true },
          { id: QUIZ_IDS.wrong, text: 'Good night', isCorrect: false },
        ],
      },
    ],
    attemptCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function studentQuiz(overrides: Partial<StudentQuiz> = {}): StudentQuiz {
  return {
    id: 'quiz-1',
    lessonId: 'lesson-2',
    title: 'Notes check',
    passingPercent: 50,
    maxAttempts: 3,
    attemptsUsed: 0,
    attemptsRemaining: 3,
    passed: false,
    bestScorePercent: null,
    questions: [
      {
        id: 'q-1',
        prompt: 'How do you greet in the morning?',
        type: 'SINGLE',
        points: 1,
        options: [
          { id: 'o-1', text: 'Good morning' },
          { id: 'o-2', text: 'Good night' },
        ],
      },
      {
        id: 'q-2',
        prompt: 'Which are polite words?',
        type: 'MULTIPLE',
        points: 1,
        options: [
          { id: 'o-3', text: 'Please' },
          { id: 'o-4', text: 'Thank you' },
          { id: 'o-5', text: 'Go away' },
        ],
      },
    ],
    ...overrides,
  };
}

export function quizResult(overrides: Partial<QuizAttemptResult> = {}): QuizAttemptResult {
  return {
    id: 'attempt-1',
    attemptNumber: 1,
    scorePercent: 100,
    passed: true,
    submittedAt: NOW,
    questions: [
      { questionId: 'q-1', correct: true },
      { questionId: 'q-2', correct: true },
    ],
    lessonCompleted: true,
    courseProgressPercent: 100,
    attemptsRemaining: 2,
    ...overrides,
  };
}

export function myCertificate(overrides: Partial<MyCertificate> = {}): MyCertificate {
  return {
    id: 'cert-1',
    certificateNumber: CERT_NUMBER,
    course: { id: 'course-1', title: 'Spoken English', slug: 'spoken-english' },
    issuedAt: NOW,
    revoked: false,
    revokedAt: null,
    ...overrides,
  };
}

export function certificateDetail(overrides: Partial<CertificateDetail> = {}): CertificateDetail {
  return {
    ...myCertificate(),
    studentName: 'Asha Student',
    issuerName: 'Sunrise Academy',
    verificationPath: `/api/v1/certificates/${CERT_NUMBER}`,
    ...overrides,
  };
}

export function verification(
  overrides: Partial<CertificateVerification> = {},
): CertificateVerification {
  return {
    valid: true,
    certificateNumber: CERT_NUMBER,
    studentName: 'Asha Student',
    courseTitle: 'Spoken English',
    issuedAt: NOW,
    revoked: false,
    ...overrides,
  };
}

export function adminCertificate(overrides: Partial<AdminCertificate> = {}): AdminCertificate {
  return {
    id: 'cert-1',
    certificateNumber: CERT_NUMBER,
    user: { id: 'user-student', name: 'Asha Student', email: 'asha@example.com' },
    course: { id: 'course-1', title: 'Spoken English', slug: 'spoken-english' },
    issuedAt: NOW,
    revokedAt: null,
    revokedReason: null,
    revokedBy: null,
    ...overrides,
  };
}
