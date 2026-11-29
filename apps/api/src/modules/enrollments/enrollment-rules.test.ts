import { describe, expect, it } from 'vitest';
import {
  AccessPolicyError,
  accessWindowProblem,
  activeEnrollmentKey,
  computeExpiresAt,
  effectivePricePaise,
  effectiveStatus,
  selfEnrollmentBlock,
} from './enrollment-rules.js';

const NOW = new Date('2026-11-01T10:00:00.000Z');
const DAY = 86_400_000;

describe('computeExpiresAt', () => {
  it('LIFETIME never ends', () => {
    expect(
      computeExpiresAt({ accessPolicy: 'LIFETIME', accessDays: 30, accessEndsAt: null }, NOW),
    ).toBeNull();
  });

  it('DAYS_AFTER_ENROLLMENT ends exactly N × 24 h after enrolling', () => {
    const expires = computeExpiresAt(
      { accessPolicy: 'DAYS_AFTER_ENROLLMENT', accessDays: 30, accessEndsAt: null },
      NOW,
    );
    expect(expires?.toISOString()).toBe(new Date(NOW.getTime() + 30 * DAY).toISOString());
  });

  it('FIXED_DATE ends at the course end date, whenever the student enrolls', () => {
    const end = new Date('2027-03-31T18:29:59.999Z'); // end of 31 Mar IST
    const policy = { accessPolicy: 'FIXED_DATE' as const, accessDays: null, accessEndsAt: end };
    expect(computeExpiresAt(policy, NOW)?.toISOString()).toBe(end.toISOString());
    expect(computeExpiresAt(policy, new Date(NOW.getTime() + 50 * DAY))?.toISOString()).toBe(
      end.toISOString(),
    );
  });

  it('throws for incomplete policies', () => {
    expect(() =>
      computeExpiresAt(
        { accessPolicy: 'DAYS_AFTER_ENROLLMENT', accessDays: null, accessEndsAt: null },
        NOW,
      ),
    ).toThrow(AccessPolicyError);
    expect(() =>
      computeExpiresAt({ accessPolicy: 'FIXED_DATE', accessDays: null, accessEndsAt: null }, NOW),
    ).toThrow(AccessPolicyError);
  });
});

describe('accessWindowProblem', () => {
  const fixed = (accessEndsAt: Date | null) =>
    ({ accessPolicy: 'FIXED_DATE', accessDays: null, accessEndsAt }) as const;

  it('allows a course whose access has not ended', () => {
    expect(accessWindowProblem(fixed(new Date(NOW.getTime() + DAY)), NOW)).toBeNull();
    expect(
      accessWindowProblem({ accessPolicy: 'LIFETIME', accessDays: null, accessEndsAt: null }, NOW),
    ).toBeNull();
  });

  it('refuses a FIXED_DATE course whose end date has passed, or an incomplete policy', () => {
    expect(accessWindowProblem(fixed(NOW), NOW)).toMatch(/access period of this course has ended/);
    expect(accessWindowProblem(fixed(new Date(NOW.getTime() - DAY)), NOW)).toMatch(/has ended/);
    expect(accessWindowProblem(fixed(null), NOW)).toMatch(/no access end date/);
  });
});

describe('effectiveStatus', () => {
  it('treats an ACTIVE enrollment at or past its end date as EXPIRED', () => {
    expect(effectiveStatus({ status: 'ACTIVE', expiresAt: null }, NOW)).toBe('ACTIVE');
    expect(effectiveStatus({ status: 'ACTIVE', expiresAt: new Date(NOW.getTime() + 1) }, NOW)).toBe(
      'ACTIVE',
    );
    expect(effectiveStatus({ status: 'ACTIVE', expiresAt: NOW }, NOW)).toBe('EXPIRED');
    expect(effectiveStatus({ status: 'REVOKED', expiresAt: null }, NOW)).toBe('REVOKED');
    expect(effectiveStatus({ status: 'EXPIRED', expiresAt: null }, NOW)).toBe('EXPIRED');
  });
});

describe('selfEnrollmentBlock', () => {
  const allow = { allowRepurchase: true };
  const deny = { allowRepurchase: false };
  const past = new Date(NOW.getTime() - DAY);

  it('allows a first enrollment', () => {
    expect(selfEnrollmentBlock(null, deny, NOW)).toBeNull();
  });

  it('refuses a student who still has access', () => {
    expect(selfEnrollmentBlock({ status: 'ACTIVE', expiresAt: null }, allow, NOW)).toBe(
      'ALREADY_ENROLLED',
    );
  });

  it('never undoes an admin revoke', () => {
    expect(selfEnrollmentBlock({ status: 'REVOKED', expiresAt: null }, allow, NOW)).toBe(
      'ENROLLMENT_REVOKED',
    );
  });

  it('allows enrolling again after expiry only when the course allows repurchase', () => {
    for (const latest of [
      { status: 'EXPIRED' as const, expiresAt: past },
      { status: 'ACTIVE' as const, expiresAt: past }, // lapsed, job not run yet
    ]) {
      expect(selfEnrollmentBlock(latest, allow, NOW)).toBeNull();
      expect(selfEnrollmentBlock(latest, deny, NOW)).toBe('REPURCHASE_NOT_ALLOWED');
    }
  });
});

describe('helpers', () => {
  it('builds the active key and the effective price', () => {
    expect(activeEnrollmentKey('u', 'c')).toBe('u:c');
    expect(effectivePricePaise({ pricePaise: 1000, salePricePaise: null })).toBe(1000);
    expect(effectivePricePaise({ pricePaise: 1000, salePricePaise: 0 })).toBe(0);
  });
});
