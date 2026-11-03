// Creates an ADMIN account from the server's shell (docs/SECURITY.md §2). Run from apps/api:
//   development:  npm run admin:create -- --email you@example.com --name "Your Name"
//   production:   npm run admin:create:dist -- --email …   (after `npm run build`; no tsx needed)
// The password is read from the terminal with echo off and is never accepted from args or env.
import { createInterface } from 'node:readline/promises';
import { emailSchema, passwordSchema, personNameSchema } from '@avp/shared';
import type { z } from 'zod';
import { parseEnv } from '../config/env.js';
import { loadEnvFile } from '../config/load-env.js';
import { createPrismaClient } from '../lib/prisma.js';
import { CreateAdminError, createAdmin } from '../modules/auth/create-admin.service.js';
import {
  ADMIN_CREATE_USAGE,
  CliUsageError,
  parseAdminCreateArgs,
  type AdminCreateArgs,
} from './admin-create-args.js';

const MAX_PASSWORD_ATTEMPTS = 3;

class CliAbort extends Error {}

function fail(message: string, exitCode = 1): never {
  console.error(message);
  process.exit(exitCode);
}

async function promptLine(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => {
    rl.close();
    process.stdout.write('\n');
    process.exit(130);
  });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

/** Reads one line from the TTY in raw mode without echoing it. */
function promptHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  process.stdout.write(question);
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error?: Error) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\r' || char === '\n') {
          finish();
          return;
        }
        if (char === '\u0003' || (char === '\u0004' && value === '')) {
          finish(new CliAbort('Aborted.'));
          return;
        }
        // Arrow/function keys arrive as one escape sequence per chunk; drop it rather than
        // silently adding its printable tail (e.g. "[A") to the password.
        if (char === '\u001b') break;
        if (char === '\u007f' || char === '\b') {
          value = Array.from(value).slice(0, -1).join('');
        } else if (char >= ' ') {
          value += char;
        }
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

async function resolveField(
  fromArgs: string | undefined,
  label: string,
  schema: z.ZodType<string, string>,
): Promise<string> {
  if (fromArgs !== undefined) {
    const result = schema.safeParse(fromArgs);
    if (!result.success) fail(`${label}: ${result.error.issues[0]?.message ?? 'invalid'}`);
    return result.data;
  }
  for (;;) {
    const result = schema.safeParse(await promptLine(`${label}: `));
    if (result.success) return result.data;
    console.error(`  ${result.error.issues[0]?.message ?? 'Invalid value'}`);
  }
}

async function readNewPassword(): Promise<string> {
  for (let attempt = 1; attempt <= MAX_PASSWORD_ATTEMPTS; attempt++) {
    const password = await promptHidden('Password: ');
    const result = passwordSchema.safeParse(password);
    if (!result.success) {
      console.error(`  ${result.error.issues[0]?.message ?? 'Invalid password'}`);
      continue;
    }
    if ((await promptHidden('Confirm password: ')) !== password) {
      console.error('  Passwords do not match.');
      continue;
    }
    return password;
  }
  return fail('Too many failed attempts.');
}

function parseArgsOrExit(): AdminCreateArgs {
  try {
    return parseAdminCreateArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof CliUsageError) fail(`${err.message}\n\n${ADMIN_CREATE_USAGE}`, 2);
    throw err;
  }
}

async function main(): Promise<void> {
  const args = parseArgsOrExit();
  if (args.help) {
    console.log(ADMIN_CREATE_USAGE);
    return;
  }
  if (!process.stdin.isTTY) {
    fail('admin:create must be run from an interactive terminal (stdin is not a TTY).');
  }

  loadEnvFile();
  const env = parseEnv(process.env);

  const email = await resolveField(args.email, 'Email', emailSchema);
  const name = await resolveField(args.name, 'Name', personNameSchema);
  const password = await readNewPassword();

  const prisma = createPrismaClient({ ...env, DATABASE_CONNECTION_LIMIT: 2 });
  try {
    const admin = await createAdmin(prisma, {
      email,
      name,
      password,
      additional: args.additional,
    });
    console.log(`Created admin ${admin.email} (id ${admin.id}).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  if (err instanceof CreateAdminError || err instanceof CliAbort) {
    console.error(err.message);
  } else {
    // Unexpected errors (e.g. from Prisma) can echo query arguments, so hashes are masked.
    const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
    console.error(detail.replace(/\$argon2[a-z]*\$[^\s"'`]+/g, '[REDACTED]'));
  }
  // 130 matches Ctrl+C at the line prompts (and the shell convention for SIGINT).
  process.exitCode = err instanceof CliAbort ? 130 : 1;
});
