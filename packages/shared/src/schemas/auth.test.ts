import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  changePasswordRequestSchema,
  emailSchema,
  isCommonPassword,
  loginRequestSchema,
  oneTimeTokenSchema,
  passwordSchema,
  personNameSchema,
  registerRequestSchema,
  updateProfileRequestSchema,
} from './auth.js';

describe('passwordSchema', () => {
  it('accepts the minimum and maximum lengths', () => {
    expect(passwordSchema.safeParse('x'.repeat(PASSWORD_MIN_LENGTH)).success).toBe(true);
    expect(passwordSchema.safeParse('x'.repeat(PASSWORD_MAX_LENGTH)).success).toBe(true);
  });

  it('rejects passwords outside the length range', () => {
    expect(passwordSchema.safeParse('x'.repeat(PASSWORD_MIN_LENGTH - 1)).success).toBe(false);
    expect(passwordSchema.safeParse('x'.repeat(PASSWORD_MAX_LENGTH + 1)).success).toBe(false);
  });

  it('has no composition rules', () => {
    expect(passwordSchema.safeParse('correct horse battery').success).toBe(true);
  });

  it.each(['password123', 'PASSWORD123', 'QwertyUiop', '1234567890'])(
    'rejects the common password %s',
    (value) => {
      const result = passwordSchema.safeParse(value);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toMatch(/too common/);
    },
  );

  it('does not trim the password', () => {
    expect(passwordSchema.parse('  spaced password  ')).toBe('  spaced password  ');
  });
});

describe('isCommonPassword', () => {
  it('is case-insensitive', () => {
    expect(isCommonPassword('Welcome123')).toBe(true);
    expect(isCommonPassword('a-much-less-common-one')).toBe(false);
  });
});

describe('emailSchema', () => {
  it('trims and lowercases', () => {
    expect(emailSchema.parse('  Admin@Example.COM ')).toBe('admin@example.com');
  });

  it.each(['', 'not-an-email', 'a@', `${'a'.repeat(250)}@example.com`])('rejects %j', (value) => {
    expect(emailSchema.safeParse(value).success).toBe(false);
  });
});

describe('registerRequestSchema', () => {
  const valid = { name: 'Asha', email: 'Asha@Example.com', password: 'a long passphrase' };

  it('normalises a valid body', () => {
    expect(registerRequestSchema.parse(valid)).toEqual({ ...valid, email: 'asha@example.com' });
  });

  it.each(['role', 'status', 'emailVerifiedAt', 'id'])('rejects the extra key %s', (key) => {
    expect(registerRequestSchema.safeParse({ ...valid, [key]: 'ADMIN' }).success).toBe(false);
  });
});

describe('personNameSchema', () => {
  it.each(['Asha', "Mary-Jane O'Neil", 'Dr. A. P. J. Kalam', 'Louis XIV', 'Anne 2nd', 'राज कुमार'])(
    'accepts %j',
    (name) => {
      expect(personNameSchema.safeParse(name).success).toBe(true);
    },
  );

  it.each([
    'visit https://evil.example',
    'go to www.evil.example',
    'mail help@evil.example',
    'call +1 5550 1234',
    'call 98765',
    '<b>Asha</b>',
    '   ',
  ])('rejects %j', (name) => {
    expect(personNameSchema.safeParse(name).success).toBe(false);
  });
});

describe('loginRequestSchema', () => {
  it('does not apply the password policy (existing passwords must still work)', () => {
    expect(loginRequestSchema.safeParse({ email: 'a@b.co', password: 'short' }).success).toBe(true);
    expect(loginRequestSchema.safeParse({ email: 'a@b.co', password: '' }).success).toBe(false);
  });
});

describe('oneTimeTokenSchema', () => {
  it('accepts 43-character base64url tokens only', () => {
    expect(oneTimeTokenSchema.safeParse('A'.repeat(43)).success).toBe(true);
    expect(oneTimeTokenSchema.safeParse('A'.repeat(42)).success).toBe(false);
    expect(oneTimeTokenSchema.safeParse(`${'A'.repeat(42)}=`).success).toBe(false);
  });
});

describe('updateProfileRequestSchema', () => {
  it('accepts a name or phone, and clears the phone with null or an empty string', () => {
    expect(updateProfileRequestSchema.parse({ phone: '+91 98765 43210' })).toEqual({
      phone: '+91 98765 43210',
    });
    expect(updateProfileRequestSchema.parse({ phone: '' })).toEqual({ phone: null });
    expect(updateProfileRequestSchema.parse({ phone: null })).toEqual({ phone: null });
  });

  it('rejects empty updates, bad phones and extra keys', () => {
    expect(updateProfileRequestSchema.safeParse({}).success).toBe(false);
    expect(updateProfileRequestSchema.safeParse({ phone: 'call me' }).success).toBe(false);
    expect(updateProfileRequestSchema.safeParse({ name: 'A', email: 'x@y.z' }).success).toBe(false);
  });
});

describe('changePasswordRequestSchema', () => {
  it('requires a different new password that meets the policy', () => {
    const same = { currentPassword: 'a long passphrase', newPassword: 'a long passphrase' };
    expect(changePasswordRequestSchema.safeParse(same).success).toBe(false);
    expect(
      changePasswordRequestSchema.safeParse({ currentPassword: 'x', newPassword: 'password123' })
        .success,
    ).toBe(false);
    expect(
      changePasswordRequestSchema.safeParse({
        currentPassword: 'old one',
        newPassword: 'a brand new passphrase',
      }).success,
    ).toBe(true);
  });
});
