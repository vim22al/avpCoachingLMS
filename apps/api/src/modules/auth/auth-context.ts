import type { AuthUser } from '@avp/shared';
import type { Role, UserStatus } from '../../generated/prisma/client.js';

/** The signed-in user as loaded for each request (never includes the password hash). */
export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: UserStatus;
  emailVerifiedAt: Date | null;
}

export interface CurrentSession {
  id: string;
  csrfSecret: string;
  deviceId: string | null;
  expiresAt: Date;
}

/** Set on every API request by the session loader; null means anonymous. */
export interface AuthContext {
  user: SessionUser;
  session: CurrentSession;
}

/** Request facts that services record (audit rows, session metadata) without seeing `req`. */
export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

export const sessionUserSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  status: true,
  emailVerifiedAt: true,
} as const;

/** Public projection used by every auth response (docs/API.md §3). */
export function toAuthUser(user: SessionUser): AuthUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    emailVerified: user.emailVerifiedAt !== null,
  };
}
