import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { clearCsrfToken } from '../src/lib/api-client';

// jsdom doesn't implement scrolling; React Router's ScrollRestoration calls it.
Object.defineProperty(window, 'scrollTo', { value: vi.fn(), writable: true });

// findBy*/waitFor give up after 1 s by default; the first render of a lazy route can take longer
// when the machine is busy (e.g. the API tests running at the same time).
configure({ asyncUtilTimeout: 4000 });

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  // The API client caches the CSRF token in module state.
  clearCsrfToken();
});
