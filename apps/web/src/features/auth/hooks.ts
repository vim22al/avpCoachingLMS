import type { AuthUser, LoginRequest, RegisterRequest } from '@avp/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ApiError, clearCsrfToken, getCsrfToken } from '../../lib/api-client';
import * as authApi from './api';
import { authKeys } from './query-keys';

/**
 * Switches the cache to a new signed-in user (or to signed out): the CSRF token changes, and
 * anything cached for the previous user must not be shown to the next one.
 */
export function setSignedInUser(queryClient: QueryClient, user: AuthUser | null): void {
  clearCsrfToken();
  queryClient.removeQueries({
    predicate: (query) => query.queryKey.join('/') !== authKeys.me.join('/'),
  });
  queryClient.setQueryData(authKeys.me, user);
  // Fetch the new token now so the next form submit doesn't wait for it.
  getCsrfToken().catch(() => undefined);
}

/**
 * Re-reads GET /auth/me after an action that may or may not have ended this browser's session
 * (a reset link opened while signed in, possibly as someone else). Only if the signed-in user
 * actually changed is the cache switched over; otherwise the current user stays signed in.
 */
export async function refreshSignedInUser(queryClient: QueryClient): Promise<void> {
  const before = queryClient.getQueryData<AuthUser | null>(authKeys.me) ?? null;
  clearCsrfToken();
  try {
    const after = await queryClient.query({
      queryKey: authKeys.me,
      queryFn: authApi.fetchMe,
      staleTime: 0,
    });
    if ((after?.id ?? null) !== (before?.id ?? null)) setSignedInUser(queryClient, after);
  } catch {
    // Unknown state: the next /auth/me (or a 401) settles it.
  }
}

/** The signed-in user from GET /auth/me (`null` when signed out). */
export function useCurrentUser() {
  return useQuery({
    queryKey: authKeys.me,
    queryFn: authApi.fetchMe,
    staleTime: 5 * 60_000,
  });
}

/**
 * While the signed-in user's email is unverified, reads GET /auth/me again whenever the page
 * comes back into view or gets the focus. The emailed link opens (and verifies) in another tab
 * or app, so a page waiting for it (checkout, free enrollment) unlocks without a reload. Focus
 * and visibility often change together; they share one request.
 */
export function useRecheckWhileUnverified(): void {
  const { data: user, refetch } = useCurrentUser();
  const unverified = user?.emailVerified === false;
  useEffect(() => {
    if (!unverified) return;
    const recheck = () => {
      if (document.visibilityState !== 'hidden') void refetch({ cancelRefetch: false });
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [unverified, refetch]);
}

export interface AuthState {
  user: AuthUser | null;
  /** True until the first /auth/me answer arrives. */
  isLoading: boolean;
  /** /auth/me itself failed (network or server error), so the session state is unknown. */
  isError: boolean;
  isAdmin: boolean;
  refetch: () => void;
}

export function useAuth(): AuthState {
  const query = useCurrentUser();
  const user = query.data ?? null;
  return {
    user,
    isLoading: query.isPending,
    isError: query.isError && query.data === undefined,
    isAdmin: user?.role === 'ADMIN',
    refetch: () => void query.refetch(),
  };
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginRequest) => authApi.login(input),
    onSuccess: (user) => setSignedInUser(queryClient, user),
  });
}

/** Registration sends the verification email but does not sign the user in. */
export function useRegister() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RegisterRequest) => authApi.register(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.me }),
  });
}

interface LogoutOptions {
  /**
   * Runs after the server logout but before the UI switches to signed out, e.g. leaving a
   * protected page first so its guard doesn't bounce to /login?next=… on the way out.
   */
  beforeSignOut?: () => Promise<void> | void;
}

export function useLogout({ beforeSignOut }: LogoutOptions = {}) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      try {
        await authApi.logout();
      } catch (error) {
        // Already signed out on the server (expired or revoked session): still a successful logout.
        if (!(error instanceof ApiError && error.status === 401)) throw error;
      }
    },
    onSuccess: async () => {
      await beforeSignOut?.();
      setSignedInUser(queryClient, null);
    },
  });
}

export function useResendVerification() {
  return useMutation({ mutationFn: authApi.resendVerification });
}
