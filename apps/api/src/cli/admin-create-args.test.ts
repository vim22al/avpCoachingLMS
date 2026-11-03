import { describe, expect, it } from 'vitest';
import { CliUsageError, parseAdminCreateArgs } from './admin-create-args.js';

describe('parseAdminCreateArgs', () => {
  it('defaults to prompting for everything', () => {
    expect(parseAdminCreateArgs([])).toEqual({
      email: undefined,
      name: undefined,
      additional: false,
      help: false,
    });
  });

  it('reads --email, --name and --additional', () => {
    expect(
      parseAdminCreateArgs(['--email', 'a@example.com', '--name=Asha Verma', '--additional']),
    ).toEqual({ email: 'a@example.com', name: 'Asha Verma', additional: true, help: false });
  });

  it.each([['--password', 'secret'], ['--password=secret'], ['--pass', 'x'], ['-pw']])(
    'refuses a password argument (%s)',
    (...argv) => {
      expect(() => parseAdminCreateArgs(argv)).toThrow(/never accepted as arguments/);
    },
  );

  it('rejects unknown options and positionals', () => {
    expect(() => parseAdminCreateArgs(['--role', 'ADMIN'])).toThrow(CliUsageError);
    expect(() => parseAdminCreateArgs(['someone@example.com'])).toThrow(CliUsageError);
  });
});
