import { hash, verify, type Options } from '@node-rs/argon2';

// Argon2id, OWASP minimum (docs/SECURITY.md §2). Benchmark on the target host in Phase 4 and tune
// here only; existing hashes keep verifying because the parameters are stored in each PHC string.
export const PASSWORD_HASH_OPTIONS = {
  // Algorithm.Argon2id; the package's enum is an ambient const enum, which verbatimModuleSyntax
  // cannot reference (and it does not exist at runtime), so the numeric value is used.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment
  algorithm: 2,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const satisfies Options;

export function hashPassword(password: string): Promise<string> {
  return hash(password, PASSWORD_HASH_OPTIONS);
}

/** Returns false (never throws) for a wrong password or a malformed/unsupported stored hash. */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}
