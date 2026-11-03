import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  DashboardResponse,
  MyOrderListResponse,
  MyTicketListResponse,
  SupportTicketDetail,
} from '@avp/shared';
import {
  API,
  createTestUser,
  deleteTestUsers,
  emailFactory,
  expectStatus,
  newAgent,
  signedInAgent,
  type Agent,
} from './helpers/auth.js';
import { call } from './helpers/courses.js';
import { expectError, learningFixtures } from './helpers/learning.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Purchase history and student support tickets (PRD §4.7), incl. student isolation.

const { app, prisma } = buildTestAppWithDeps();
const fx = learningFixtures(prisma, 'support');
const emailFor = emailFactory('support');
const emails = { alice: emailFor('alice'), bob: emailFor('bob') };
const users = {} as Record<keyof typeof emails, string>;
let alice: Agent;
let bob: Agent;
const orderIds: string[] = [];

type Ticket = { data: SupportTicketDetail };

async function newTicket(agent: Agent, subject = 'Cannot open lesson 3') {
  const res = await call(agent, 'post', '/me/support-tickets', {
    subject,
    category: 'ACCESS',
    message: 'The video says <b>not ready</b>.',
  });
  return (expectStatus(res, 201).body as Ticket).data;
}

beforeAll(async () => {
  users.alice = (await createTestUser(prisma, { email: emails.alice, name: 'Alice Learner' })).id;
  users.bob = (await createTestUser(prisma, { email: emails.bob })).id;
  alice = await signedInAgent(app, emails.alice);
  bob = await signedInAgent(app, emails.bob);
});

afterAll(async () => {
  await prisma.supportTicket.deleteMany({ where: { userId: { in: Object.values(users) } } });
  await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  await fx.cleanup(Object.values(users));
  await deleteTestUsers(prisma, Object.values(emails));
  await disconnectTestPrisma();
});

describe('support tickets', () => {
  it('creates a ticket from the session user, with the first message', async () => {
    const ticket = await newTicket(alice);
    expect(ticket).toMatchObject({
      subject: 'Cannot open lesson 3',
      category: 'ACCESS',
      status: 'OPEN',
      messageCount: 1,
      messages: [{ body: 'The video says <b>not ready</b>.', fromSupport: false }],
    });
    const row = await prisma.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(row).toMatchObject({ userId: users.alice, email: emails.alice, name: 'Alice Learner' });
  });

  it('validates the body strictly (no userId, email or status from the client)', async () => {
    for (const body of [
      { subject: 'Hi', category: 'ACCESS', message: 'x' },
      { subject: 'Valid subject', category: 'NOPE', message: 'x' },
      { subject: 'Valid subject', category: 'ACCESS', message: '   ' },
      { subject: 'Valid subject', category: 'ACCESS', message: 'x', userId: users.bob },
      { subject: 'Valid subject', category: 'ACCESS', message: 'x', status: 'CLOSED' },
      { subject: 'Valid subject', category: 'ACCESS', message: 'x'.repeat(5001) },
    ]) {
      expectError(await call(alice, 'post', '/me/support-tickets', body), 400, 'VALIDATION_ERROR');
    }
  });

  it('lists and shows only the student’s own tickets', async () => {
    const mine = await newTicket(alice, 'Second question');
    const theirs = await newTicket(bob, 'Bob question');
    const list = (
      expectStatus(await alice.get(`${API}/me/support-tickets`), 200).body as MyTicketListResponse
    ).data.map((t) => t.id);
    expect(list).toContain(mine.id);
    expect(list).not.toContain(theirs.id);
    expectStatus(await alice.get(`${API}/me/support-tickets/${mine.id}`), 200);
    // Another student's ticket behaves exactly like an unknown one.
    expectError(await alice.get(`${API}/me/support-tickets/${theirs.id}`), 404, 'NOT_FOUND');
    expectError(await alice.get(`${API}/me/support-tickets/${randomUUID()}`), 404, 'NOT_FOUND');
    expectError(
      await call(alice, 'post', `/me/support-tickets/${theirs.id}/messages`, { body: 'hijack' }),
      404,
      'NOT_FOUND',
    );
    expect(await prisma.supportTicketMessage.count({ where: { ticketId: theirs.id } })).toBe(1);
    const filtered = (await alice.get(`${API}/me/support-tickets?status=CLOSED`))
      .body as MyTicketListResponse;
    expect(filtered.data).toEqual([]);
  });

  it('adds replies; a reply reopens a resolved ticket; closed tickets refuse replies', async () => {
    const ticket = await newTicket(alice, 'Reply flow');
    await prisma.supportTicketMessage.create({
      data: { ticketId: ticket.id, isFromAdmin: true, body: 'Fixed now.' },
    });
    await prisma.supportTicket.update({ where: { id: ticket.id }, data: { status: 'RESOLVED' } });
    const res = await call(alice, 'post', `/me/support-tickets/${ticket.id}/messages`, {
      body: 'Still broken',
    });
    const detail = (expectStatus(res, 201).body as Ticket).data;
    expect(detail.status).toBe('OPEN');
    expect(detail.messages.map((m) => [m.body, m.fromSupport])).toEqual([
      ['The video says <b>not ready</b>.', false],
      ['Fixed now.', true],
      ['Still broken', false],
    ]);
    // Staff identity is never exposed.
    expect(JSON.stringify(detail)).not.toMatch(/authorId|isFromAdmin/);

    await prisma.supportTicket.update({ where: { id: ticket.id }, data: { status: 'CLOSED' } });
    expectError(
      await call(alice, 'post', `/me/support-tickets/${ticket.id}/messages`, { body: 'Hello?' }),
      409,
      'ILLEGAL_STATE',
    );
  });

  it('rate-limits ticket creation per user', async () => {
    const limited = buildTestAppWithDeps({ env: { RATE_LIMIT_ENABLED: 'true' } }).app;
    const agent = await signedInAgent(limited, emails.bob);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await call(agent, 'post', '/me/support-tickets', {
        subject: `Limit ${i}`,
        category: 'OTHER',
        message: 'x',
      });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
  });

  it('needs a session', async () => {
    expectError(await newAgent(app).get(`${API}/me/support-tickets`), 401, 'UNAUTHENTICATED');
  });
});

describe('GET /me/orders', () => {
  it('is empty before any purchase', async () => {
    const res = await bob.get(`${API}/me/orders`);
    expect(expectStatus(res, 200).body).toEqual({
      data: [],
      meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 },
    });
  });

  it('lists only the student’s own orders, with item snapshots', async () => {
    const { courseId } = await fx.course({ pricePaise: 49_900 });
    const make = async (userId: string, status: 'PAID' | 'FAILED') => {
      const order = await prisma.order.create({
        data: {
          orderNumber: `T-${randomUUID().slice(0, 18)}`,
          userId,
          status,
          subtotalPaise: 49_900,
          totalPaise: 49_900,
          paidAt: status === 'PAID' ? new Date() : null,
          items: {
            create: {
              courseId,
              courseTitleSnapshot: 'Snapshot title',
              unitPricePaise: 49_900,
              finalPricePaise: 49_900,
            },
          },
        },
      });
      orderIds.push(order.id);
      return order.id;
    };
    const paid = await make(users.alice, 'PAID');
    const failed = await make(users.alice, 'FAILED');
    const other = await make(users.bob, 'PAID');

    const list = expectStatus(await alice.get(`${API}/me/orders`), 200).body as MyOrderListResponse;
    expect(list.data.map((o) => o.id).sort()).toEqual([paid, failed].sort());
    expect(list.data.find((o) => o.id === paid)).toMatchObject({
      status: 'PAID',
      totalPaise: 49_900,
      currency: 'INR',
      items: [{ courseId, courseTitle: 'Snapshot title', finalPricePaise: 49_900 }],
    });
    expect(JSON.stringify(list)).not.toContain(other);

    // The dashboard shows completed purchases only.
    const dashboard = (await alice.get(`${API}/me/dashboard`)).body as { data: DashboardResponse };
    expect(dashboard.data.recentPurchases.map((o) => o.id)).toEqual([paid]);

    expectError(await alice.get(`${API}/me/orders?page=0`), 400, 'VALIDATION_ERROR');
    expectError(await alice.get(`${API}/me/orders?userId=${users.bob}`), 400, 'VALIDATION_ERROR');
  });
});
