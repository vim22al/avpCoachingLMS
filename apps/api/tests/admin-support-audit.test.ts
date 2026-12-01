import { randomUUID } from 'node:crypto';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminAuditLogListResponse,
  AdminTicketDetail,
  AdminTicketListResponse,
  SupportTicketDetail,
} from '@avp/shared';
import { redactAuditMetadata } from '../src/modules/audit/audit-log.service.js';
import {
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  newAgent,
  postWithCsrf,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call } from './helpers/courses.js';
import { expectError } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Admin support inbox and audit log viewer (docs/API.md §8).

const { app, prisma, emails: mailbox } = buildTestAppWithDeps();
const emailFor = emailFactory('inbox');
const emails = { admin: emailFor('admin'), student: emailFor('student') };
const users = {} as Record<keyof typeof emails, string>;
const runId = randomUUID().slice(0, 8);
const guestEmail = `guest-${runId}@example.test`;
let admin: Agent;
let student: Agent;
let studentTicketId: string;

beforeAll(async () => {
  users.admin = (await createTestUser(prisma, { email: emails.admin, role: 'ADMIN' })).id;
  users.student = (
    await createTestUser(prisma, { email: emails.student, name: 'Inbox Student' })
  ).id;
  admin = await signedInAgent(app, emails.admin);
  student = await signedInAgent(app, emails.student);
  const res = await call(student, 'post', '/me/support-tickets', {
    subject: `Cannot open lesson ${runId}`,
    category: 'ACCESS',
    message: 'The video does not load.',
  });
  studentTicketId = (expectStatus(res, 201).body as { data: SupportTicketDetail }).data.id;
  expectStatus(
    await postWithCsrf(newAgent(app), '/contact', {
      name: 'Guest Person',
      email: guestEmail,
      subject: `Pricing question ${runId}`,
      message: 'Do you offer group discounts?',
    }),
    204,
  );
}, 60_000);

afterAll(async () => {
  await prisma.supportTicket.deleteMany({
    where: { OR: [{ userId: users.student }, { email: guestEmail }] },
  });
  await prisma.auditLog.deleteMany({ where: { requestId: `audit-test-${runId}` } });
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
}, 60_000);

const ticket = (res: request.Response) => (res.body as { data: AdminTicketDetail }).data;

describe('support inbox', () => {
  it('lists and filters tickets from students and the contact form', async () => {
    const all = expectStatus(await call(admin, 'get', `/admin/support/tickets?q=${runId}`), 200)
      .body as AdminTicketListResponse;
    expect(all.data).toHaveLength(2);
    const guest = all.data.find((t) => t.category === 'CONTACT')!;
    expect(guest).toMatchObject({ user: null, email: guestEmail, name: 'Guest Person' });
    const own = all.data.find((t) => t.id === studentTicketId)!;
    expect(own.user).toEqual({ id: users.student, name: 'Inbox Student', email: emails.student });

    const contactOnly = expectStatus(
      await call(admin, 'get', `/admin/support/tickets?q=${runId}&category=CONTACT`),
      200,
    ).body as AdminTicketListResponse;
    expect(contactOnly.data.map((t) => t.id)).toEqual([guest.id]);
    const byUser = expectStatus(
      await call(admin, 'get', `/admin/support/tickets?userId=${users.student}`),
      200,
    ).body as AdminTicketListResponse;
    expect(byUser.data.map((t) => t.id)).toEqual([studentTicketId]);
    expectError(
      await call(admin, 'get', '/admin/support/tickets?status=DONE'),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('replies: the student sees it, gets an email, and the ticket moves to IN_PROGRESS', async () => {
    const res = await call(admin, 'post', `/admin/support/tickets/${studentTicketId}/messages`, {
      body: 'Please try clearing your cache.',
    });
    const detail = ticket(expectStatus(res, 201));
    expect(detail.status).toBe('IN_PROGRESS');
    expect(detail.messages.at(-1)).toMatchObject({
      fromSupport: true,
      author: { id: users.admin },
      body: 'Please try clearing your cache.',
    });

    const mine = expectStatus(
      await call(student, 'get', `/me/support-tickets/${studentTicketId}`),
      200,
    ).body as { data: SupportTicketDetail };
    expect(mine.data.messages.at(-1)).toEqual(
      expect.objectContaining({ body: 'Please try clearing your cache.', fromSupport: true }),
    );
    // Staff identity is never shown to the student.
    expect(JSON.stringify(mine)).not.toContain(users.admin);

    const email = mailbox.to(emails.student).at(-1)!;
    expect(email.subject).toContain('Re: Cannot open lesson');
    expect(email.text).toContain('Please try clearing your cache.');
    expect(email.text).toContain(`/dashboard/support/${studentTicketId}`);
  });

  it('emails contact-form replies (no account) and honours notify=false', async () => {
    const list = expectStatus(
      await call(admin, 'get', `/admin/support/tickets?q=${runId}&category=CONTACT`),
      200,
    ).body as AdminTicketListResponse;
    const id = list.data[0]!.id;
    expectStatus(
      await call(admin, 'post', `/admin/support/tickets/${id}/messages`, {
        body: 'Yes, 10% for groups of 5+.',
        status: 'RESOLVED',
      }),
      201,
    );
    const email = mailbox.to(guestEmail).at(-1)!;
    expect(email.text).toContain('Yes, 10% for groups of 5+.');
    expect(email.text).not.toContain('/dashboard/support');

    const before = mailbox.to(guestEmail).length;
    const quiet = await call(admin, 'post', `/admin/support/tickets/${id}/messages`, {
      body: 'Internal follow-up.',
      notify: false,
    });
    expect(ticket(expectStatus(quiet, 201)).status).toBe('RESOLVED');
    expect(mailbox.to(guestEmail)).toHaveLength(before);
  });

  it('changes status; closed tickets take no replies until reopened', async () => {
    const closed = await call(admin, 'patch', `/admin/support/tickets/${studentTicketId}`, {
      status: 'CLOSED',
    });
    expect(ticket(expectStatus(closed, 200)).status).toBe('CLOSED');
    expectError(
      await call(admin, 'post', `/admin/support/tickets/${studentTicketId}/messages`, {
        body: 'One more thing',
      }),
      409,
      'ILLEGAL_STATE',
    );
    expectError(
      await call(admin, 'patch', `/admin/support/tickets/${studentTicketId}`, { status: 'GONE' }),
      400,
      'VALIDATION_ERROR',
    );
    const reopened = await call(admin, 'patch', `/admin/support/tickets/${studentTicketId}`, {
      status: 'OPEN',
    });
    expect(ticket(expectStatus(reopened, 200)).status).toBe('OPEN');
    expect(
      await prisma.auditLog.count({
        where: { action: 'support.status_change', entityId: studentTicketId },
      }),
    ).toBe(2);
    expectError(
      await call(admin, 'get', `/admin/support/tickets/${randomUUID()}`),
      404,
      'NOT_FOUND',
    );
  });

  it('never reopens a ticket closed while the student was replying', async () => {
    for (let round = 0; round < 5; round += 1) {
      const res = await call(student, 'post', '/me/support-tickets', {
        subject: `Race ${round} ${runId}`,
        category: 'ACCESS',
        message: 'First message.',
      });
      const id = (expectStatus(res, 201).body as { data: SupportTicketDetail }).data.id;
      const [close, reply] = await Promise.all([
        call(admin, 'patch', `/admin/support/tickets/${id}`, { status: 'CLOSED' }),
        call(student, 'post', `/me/support-tickets/${id}/messages`, { body: 'Any news?' }),
      ]);
      expectStatus(close, 200);
      // The reply either went first (201, then the close wins) or found the ticket closed (409).
      expect([201, 409]).toContain(reply.status);
      const row = await prisma.supportTicket.findUniqueOrThrow({ where: { id } });
      expect(row.status).toBe('CLOSED');
    }
  });
});

describe('audit log viewer', () => {
  it('filters by actor, action prefix, entity and date range', async () => {
    const res = expectStatus(
      await call(
        admin,
        'get',
        `/admin/audit-logs?actorUserId=${users.admin}&action=support.&entityType=SupportTicket&entityId=${studentTicketId}`,
      ),
      200,
    ).body as AdminAuditLogListResponse;
    expect(res.data.length).toBeGreaterThanOrEqual(3);
    for (const row of res.data) {
      expect(row.action.startsWith('support.')).toBe(true);
      expect(row.entityId).toBe(studentTicketId);
      expect(row.actor).toEqual({ id: users.admin, name: 'Test Student', email: emails.admin });
    }
    // Newest first.
    const times = res.data.map((row) => Date.parse(row.createdAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);

    const none = expectStatus(
      await call(admin, 'get', `/admin/audit-logs?actorUserId=${users.admin}&to=2001-01-01`),
      200,
    ).body as AdminAuditLogListResponse;
    expect(none.meta.total).toBe(0);
    const today = expectStatus(
      await call(
        admin,
        'get',
        `/admin/audit-logs?actorUserId=${users.admin}&from=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}`,
      ),
      200,
    ).body as AdminAuditLogListResponse;
    expect(today.meta.total).toBeGreaterThanOrEqual(3);

    expectError(
      await call(admin, 'get', '/admin/audit-logs?action=a%25b'),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await call(admin, 'get', '/admin/audit-logs?from=2002-01-01&to=2001-01-01'),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('never returns values under secret-looking keys', async () => {
    await prisma.auditLog.create({
      data: {
        actorUserId: users.admin,
        action: `test.secret_${runId}`,
        entityType: 'Test',
        requestId: `audit-test-${runId}`,
        metadata: {
          reason: 'visible',
          token: 'tok-SECRET-1',
          nested: { passwordHash: 'hash-SECRET-2', list: [{ apiKey: 'key-SECRET-3' }] },
          csrfToken: 'csrf-SECRET-4',
        },
      },
    });
    const res = expectStatus(
      await call(admin, 'get', `/admin/audit-logs?action=test.secret_${runId}`),
      200,
    ).body as AdminAuditLogListResponse;
    expect(res.data).toHaveLength(1);
    const json = JSON.stringify(res.data[0]);
    expect(json).not.toContain('SECRET');
    expect(res.data[0]!.metadata).toEqual({
      reason: 'visible',
      token: '[REDACTED]',
      nested: { passwordHash: '[REDACTED]', list: [{ apiKey: '[REDACTED]' }] },
      csrfToken: '[REDACTED]',
    });
    expect(redactAuditMetadata({ revokedSessions: 2, keys: ['a'] })).toEqual({
      revokedSessions: 2,
      keys: ['a'],
    });
  });
});
