import { describe, expect, it } from 'vitest';
import {
  createSupportTicketRequestSchema,
  myOrderListQuerySchema,
  supportMessageRequestSchema,
} from './account.js';
import {
  adminEnrollmentListQuerySchema,
  createManualEnrollmentRequestSchema,
  extendEnrollmentRequestSchema,
  lessonProgressBeaconSchema,
  lessonProgressRequestSchema,
  revokeEnrollmentRequestSchema,
  uploadResourceFieldsSchema,
} from './learning.js';

const ID = '0190a0b0-0000-7000-8000-000000000000';

describe('lessonProgressRequestSchema', () => {
  it('accepts positions in range (fractions allowed)', () => {
    expect(lessonProgressRequestSchema.parse({ positionSeconds: 12.5, playing: true })).toEqual({
      positionSeconds: 12.5,
      playing: true,
    });
  });

  it.each([
    { positionSeconds: -1, playing: true },
    { positionSeconds: 6 * 60 * 60 + 1, playing: true },
    { positionSeconds: '10', playing: true },
    { positionSeconds: 10 },
    { positionSeconds: 10, playing: true, watchedSeconds: 10 },
    { positionSeconds: 10, playing: true, userId: ID },
  ])('rejects %j', (body) => {
    expect(lessonProgressRequestSchema.safeParse(body).success).toBe(false);
  });

  it('beacon bodies add the CSRF token', () => {
    expect(
      lessonProgressBeaconSchema.parse({ positionSeconds: 1, playing: false, csrfToken: 't' }),
    ).toMatchObject({ csrfToken: 't' });
  });
});

describe('admin enrollment schemas', () => {
  it('needs a reason for manual enrollment and revoke', () => {
    expect(
      createManualEnrollmentRequestSchema.safeParse({ userId: ID, courseId: ID }).success,
    ).toBe(false);
    expect(
      createManualEnrollmentRequestSchema.parse({ userId: ID, courseId: ID, reason: ' Gift ' })
        .reason,
    ).toBe('Gift');
    expect(revokeEnrollmentRequestSchema.safeParse({ reason: 'x' }).success).toBe(false);
  });

  it('takes an ISO end date or null', () => {
    expect(extendEnrollmentRequestSchema.parse({ expiresAt: null })).toEqual({ expiresAt: null });
    expect(
      extendEnrollmentRequestSchema.safeParse({ expiresAt: '2027-01-01T00:00:00+05:30' }).success,
    ).toBe(true);
    expect(extendEnrollmentRequestSchema.safeParse({ expiresAt: 'tomorrow' }).success).toBe(false);
    expect(extendEnrollmentRequestSchema.safeParse({}).success).toBe(false);
  });

  it('parses list filters strictly', () => {
    expect(adminEnrollmentListQuerySchema.parse({ status: 'EXPIRED', q: ' ' })).toMatchObject({
      status: 'EXPIRED',
      q: undefined,
      page: 1,
    });
    expect(adminEnrollmentListQuerySchema.safeParse({ sort: 'x' }).success).toBe(false);
  });
});

describe('account schemas', () => {
  it('validates support tickets', () => {
    expect(
      createSupportTicketRequestSchema.safeParse({
        subject: 'Help me',
        category: 'PAYMENT',
        message: 'Charged twice',
      }).success,
    ).toBe(true);
    expect(
      createSupportTicketRequestSchema.safeParse({
        subject: 'Help me',
        category: 'PAYMENT',
        message: 'x',
        email: 'other@example.com',
      }).success,
    ).toBe(false);
    expect(supportMessageRequestSchema.safeParse({ body: '  ' }).success).toBe(false);
  });

  it('keeps order queries to pagination only', () => {
    expect(myOrderListQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(myOrderListQuerySchema.safeParse({ userId: ID }).success).toBe(false);
  });

  it('upload fields allow only a title', () => {
    expect(uploadResourceFieldsSchema.parse({ title: '' })).toEqual({ title: undefined });
    expect(uploadResourceFieldsSchema.safeParse({ kind: 'PDF' }).success).toBe(false);
  });
});
