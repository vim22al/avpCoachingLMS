import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LayoutDashboard } from 'lucide-react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { mockApi } from '../../tests/helpers/api';
import { DashboardLayout } from './DashboardLayout';

const NAV = [
  { label: 'Overview', to: '/area', icon: LayoutDashboard, end: true },
  { label: 'Reports', to: '/area/reports', icon: LayoutDashboard },
];

function renderLayout() {
  const router = createMemoryRouter(
    [
      {
        path: '/area',
        element: <DashboardLayout areaLabel="Test area" navItems={NAV} storageKey="test.sidebar" />,
        children: [
          { index: true, element: <p>Overview content</p> },
          { path: 'reports', element: <p>Reports content</p> },
        ],
      },
    ],
    { initialEntries: ['/area'] },
  );
  // The logo reads the brand from GET /site; here it falls back to the placeholder brand.
  mockApi();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe('DashboardLayout', () => {
  it('collapses the desktop sidebar and remembers the choice', async () => {
    renderLayout();
    const toggle = screen.getByRole('button', { name: 'Collapse sidebar' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(toggle);

    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(localStorage.getItem('test.sidebar')).toBe('1');
  });

  it('marks the current page in the navigation', async () => {
    renderLayout();
    const nav = screen.getByRole('navigation', { name: 'Test area navigation' });

    await userEvent.click(within(nav).getByRole('link', { name: 'Reports' }));

    expect(await screen.findByText('Reports content')).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Reports' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current');
  });

  it('opens the mobile drawer and closes it with Escape', async () => {
    renderLayout();

    await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    expect(screen.getAllByRole('navigation', { name: 'Test area navigation' })).toHaveLength(2);

    await userEvent.keyboard('{Escape}');
    expect(screen.getAllByRole('navigation', { name: 'Test area navigation' })).toHaveLength(1);
  });
});
