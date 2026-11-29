import { afterAll, describe, expect, it, vi } from 'vitest';
import type * as PasswordModule from '../src/modules/auth/password.js';
import { hashPassword } from '../src/modules/auth/password.js';
import {
  createTestUser,
  deleteTestUsers,
  emailFactory,
  loginAgent,
  newAgent,
} from './helpers/auth.js';
import { buildTestAppWithDeps, disconnectTestPrisma } from './helpers/test-app.js';

// Login checks the password (Argon2, a noticeable moment) before its transaction. These tests
// make a password reset or a suspension commit inside that moment, deterministically, by
// running it right after the real password check.
const hooks = vi.hoisted(() => ({ afterVerify: null as null | (() => Promise<void>) }));
vi.mock('../src/modules/auth/password.js', async (importOriginal) => {
  const actual = await importOriginal<typeof PasswordModule>();
  return {
    ...actual,
    verifyPassword: async (hash: string, password: string) => {
      const ok = await actual.verifyPassword(hash, password);
      const hook = hooks.afterVerify;
      hooks.afterVerify = null;
      if (hook) await hook();
      return ok;
    },
  };
});

const emailFor = emailFactory('login-race');
const usedEmails: string[] = [];
const { app, prisma } = buildTestAppWithDeps();

afterAll(async () => {
  await deleteTestUsers(prisma, usedEmails);
  await disconnectTestPrisma();
});

async function student(label: string) {
  const email = emailFor(label);
  usedEmails.push(email);
  return { email, user: await createTestUser(prisma, { email }) };
}

describe('login racing a password reset or a suspension', () => {
  it('refuses a login whose password was replaced while it was being checked', async () => {
    const { email, user } = await student('reset');
    hooks.afterVerify = async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword('a brand new passphrase') },
      });
    };
    const res = await loginAgent(newAgent(app), email);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(await prisma.userSession.count({ where: { userId: user.id } })).toBe(0);
  });

  it('refuses a login of an account suspended while the password was being checked', async () => {
    const { email, user } = await student('suspend');
    hooks.afterVerify = async () => {
      await prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });
    };
    const res = await loginAgent(newAgent(app), email);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect(await prisma.userSession.count({ where: { userId: user.id } })).toBe(0);
  });

  it('still signs in when nothing changed meanwhile', async () => {
    const { email, user } = await student('plain');
    const res = await loginAgent(newAgent(app), email);
    expect(res.status).toBe(200);
    expect(await prisma.userSession.count({ where: { userId: user.id } })).toBe(1);
  });
});
