import { parseArgs } from 'node:util';

export const ADMIN_CREATE_USAGE = `Usage: npm run admin:create -- [--email <email>] [--name <name>] [--additional]

Creates an ADMIN account. Missing email/name are prompted for; the password is always
read interactively from the terminal (it is never accepted as an argument or env var).

  --email <email>   Email address for the new admin
  --name <name>     Display name for the new admin
  --additional      Allow creating an admin when one already exists
  --help            Show this message`;

export interface AdminCreateArgs {
  email: string | undefined;
  name: string | undefined;
  additional: boolean;
  help: boolean;
}

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

function parseStrict(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        email: { type: 'string' },
        name: { type: 'string' },
        additional: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }).values;
  } catch (err) {
    throw new CliUsageError(err instanceof Error ? err.message : String(err));
  }
}

export function parseAdminCreateArgs(argv: string[]): AdminCreateArgs {
  // Checked explicitly so the message explains why, instead of a generic "unknown option".
  if (argv.some((arg) => /^--?(password|pass|pw)\b/i.test(arg))) {
    throw new CliUsageError(
      'Passwords are never accepted as arguments (they end up in shell history). You will be prompted.',
    );
  }
  const values = parseStrict(argv);
  return {
    email: values.email,
    name: values.name,
    additional: values.additional,
    help: values.help,
  };
}
