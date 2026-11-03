import type { AuthContext } from '../modules/auth/auth-context.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by the session loader for every /api/v1 request; null when anonymous. */
      auth?: AuthContext | null;
      /** True when the request carried a session cookie that is expired, revoked or unknown. */
      sessionRejected?: boolean;
    }
  }
}

export {};
