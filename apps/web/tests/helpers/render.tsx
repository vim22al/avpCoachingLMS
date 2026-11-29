import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, type RouteObject } from 'react-router';
// From react-router/dom as in main.tsx, so navigations with `flushSync` (logging out) behave
// as in the app.
import { RouterProvider } from 'react-router/dom';
import { ToastProvider } from '../../src/components/ui/Toast';
import { createQueryClient } from '../../src/lib/query-client';
import { routes as appRoutes } from '../../src/routes/routes';

/** Renders the app (or the given routes) at `path` with the same providers as main.tsx. */
export function renderRoute(path: string, routes: RouteObject[] = appRoutes) {
  const queryClient = createQueryClient();
  // Failures should show at once in tests rather than after the default retries.
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { ...result, router, queryClient };
}
