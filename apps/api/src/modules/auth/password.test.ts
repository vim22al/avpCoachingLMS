import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.js';

describe('hashPassword / verifyPassword', () => {
  it('produces an Argon2id hash with the configured parameters', async () => {
    const passwordHash = await hashPassword('correct horse battery');
    expect(passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(passwordHash).not.toContain('correct horse battery');
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same password here')).not.toBe(
      await hashPassword('same password here'),
    );
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const passwordHash = await hashPassword('correct horse battery');
    expect(await verifyPassword(passwordHash, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(passwordHash, 'Correct horse battery')).toBe(false);
  });

  it.each([
    '',
    'not-a-hash',
    '$argon2id$v=19$m=19456,t=2,p=1$broken',
    '$2b$10$abcdefghijklmnopqrstuuMZ6E0yG4qXH6uXq3w9q8wV3c1sG7Y2a',
  ])('returns false for the malformed hash %j instead of throwing', async (passwordHash) => {
    expect(await verifyPassword(passwordHash, 'correct horse battery')).toBe(false);
  });
});
