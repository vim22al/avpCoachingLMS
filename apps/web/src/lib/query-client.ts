import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { authKeys } from '../features/auth/query-keys';
import { setSignedInUser } from '../features/auth/hooks';
import { ApiError } from './api-client';

export function createQueryClient(): QueryClient {
  // A request that finds the session expired or revoked signs the UI out too; the route guards
  // then send the user to the login page.
  const onError = (error: Error) => {
    if (!(error instanceof ApiError)) return;
    if (error.code !== 'SESSION_EXPIRED' && error.code !== 'UNAUTHENTICATED') return;
    if (queryClient.getQueryData(authKeys.me)) setSignedInUser(queryClient, null);
  };

  const queryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // Client errors (4xx) won't succeed on retry; network and 5xx errors get two retries.
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
          return failureCount < 2;
        },
      },
    },
  });
  return queryClient;
}
