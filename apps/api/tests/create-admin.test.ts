import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../src/lib/prisma.js';
import { CreateAdminError, createAdmin } from '../src/modules/auth/create-admin.service.js';
import { verifyPassword } from '../src/modules/auth/password.js';
import { TEST_DATABASE_URL } from './helpers/test-database.js';

const prisma = createPrismaClient({
  DATABASE_URL: TEST_DATABASE_URL,
  DATABASE_CONNECTION_LIMIT: 2,
});
const runId = randomUUID().slice(0, 8);
const PASSWORD = 'a long test passphrase';

function emailFor(label: string): string {
  return `admin-${label}-${runId}@example.test`;
}

async function cleanUp(): Promise<void> {
  // "First admin" behaviour depends on no ADMIN existing, so every admin in lms_test is removed.
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
  const ids = admins.map((admin) => admin.id);
  await prisma.auditLog.deleteMany({ where: { entityType: 'User', entityId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

beforeAll(cleanUp);
afterAll(async () => {
  await cleanUp();
  await prisma.$disconnect();
});

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  const err: unknown = await promise.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(err).toBeInstanceOf(CreateAdminError);
  expect((err as CreateAdminError).code).toBe(code);
}

describe('createAdmin', () => {
  it('creates the first admin with a verified, active account and an audit row', async () => {
    const admin = await createAdmin(prisma, {
      email: `  ${emailFor('first').toUpperCase()} `,
      name: ' First Admin ',
      password: PASSWORD,
    });
    expect(admin.email).toBe(emailFor('first'));

    const user = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(user).toMatchObject({ role: 'ADMIN', status: 'ACTIVE', name: 'First Admin' });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.passwordHash).not.toContain(PASSWORD);
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(user.passwordHash, PASSWORD)).toBe(true);

    const audit = await prisma.auditLog.findMany({ where: { entityId: admin.id } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorUserId: null,
      action: 'admin.create',
      entityType: 'User',
      metadata: { via: 'cli', additional: false },
    });
  });

  it('refuses a second admin without --additional', async () => {
    await expectCode(
      createAdmin(prisma, { email: emailFor('second'), name: 'Second', password: PASSWORD }),
      'ADMIN_EXISTS',
    );
    expect(await prisma.user.count({ where: { email: emailFor('second') } })).toBe(0);
  });

  it('allows another admin with --additional', async () => {
    const admin = await createAdmin(prisma, {
      email: emailFor('second'),
      name: 'Second',
      password: PASSWORD,
      additional: true,
    });
    expect(await prisma.user.count({ where: { role: 'ADMIN' } })).toBe(2);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: admin.id } });
    expect(audit.metadata).toEqual({ via: 'cli', additional: true });
  });

  it('refuses an email that is already registered', async () => {
    await expectCode(
      createAdmin(prisma, {
        email: emailFor('first'),
        name: 'Duplicate',
        password: PASSWORD,
        additional: true,
      }),
      'EMAIL_TAKEN',
    );
  });

  it('rejects a password that breaks the policy without touching the database', async () => {
    await expectCode(
      createAdmin(prisma, {
        email: emailFor('weak'),
        name: 'Weak',
        password: 'Password123',
        additional: true,
      }),
      'INVALID_INPUT',
    );
    expect(await prisma.user.count({ where: { email: emailFor('weak') } })).toBe(0);
  });
});
