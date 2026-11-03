import { emailSchema, passwordSchema, personNameSchema } from '@avp/shared';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { hashPassword } from './password.js';

export const createAdminInputSchema = z.object({
  email: emailSchema,
  name: personNameSchema,
  password: passwordSchema,
  additional: z.boolean().default(false),
});
export type CreateAdminInput = z.input<typeof createAdminInputSchema>;

export type CreateAdminErrorCode = 'INVALID_INPUT' | 'ADMIN_EXISTS' | 'EMAIL_TAKEN';

export class CreateAdminError extends Error {
  constructor(
    readonly code: CreateAdminErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CreateAdminError';
  }
}

export interface CreatedAdmin {
  id: string;
  email: string;
  name: string;
}

/**
 * Creates an ADMIN account (used by the admin:create CLI; there is no HTTP route for this).
 * The user row and its AuditLog row are written in one serializable transaction, so two
 * concurrent runs cannot both create the "first" admin.
 */
export async function createAdmin(
  prisma: PrismaClient,
  input: CreateAdminInput,
): Promise<CreatedAdmin> {
  const parsed = createAdminInputSchema.safeParse(input);
  if (!parsed.success) {
    // Messages come from the schemas and never include the submitted values.
    throw new CreateAdminError(
      'INVALID_INPUT',
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    );
  }
  const { email, name, password, additional } = parsed.data;

  // Hashing is deliberately slow, so it happens before the transaction opens.
  const passwordHash = await hashPassword(password);

  try {
    return await prisma.$transaction(
      async (tx) => {
        if (!additional && (await tx.user.count({ where: { role: 'ADMIN' } })) > 0) {
          throw new CreateAdminError(
            'ADMIN_EXISTS',
            'An admin account already exists. Pass --additional to create another one.',
          );
        }
        if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
          throw new CreateAdminError('EMAIL_TAKEN', 'A user with this email already exists.');
        }
        const user = await tx.user.create({
          data: {
            email,
            name,
            passwordHash,
            role: 'ADMIN',
            status: 'ACTIVE',
            emailVerifiedAt: new Date(),
          },
          select: { id: true, email: true, name: true },
        });
        await tx.auditLog.create({
          data: {
            // No actor: the account is created from the server's shell, not by a signed-in user.
            actorUserId: null,
            action: 'admin.create',
            entityType: 'User',
            entityId: user.id,
            metadata: { via: 'cli', additional },
          },
        });
        return user;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (err) {
    // A concurrent insert of the same email surfaces as a unique-constraint violation.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new CreateAdminError('EMAIL_TAKEN', 'A user with this email already exists.');
    }
    throw err;
  }
}
