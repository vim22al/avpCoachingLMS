import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, mockApi, signedInAs, STUDENT } from './helpers/api';
import { renderRoute } from './helpers/render';

describe('RequireAuth (student area)', () => {
  it('sends anonymous visitors to login with the page as a safe next', async () => {
    mockApi(signedInAs(null));
    const { router } = renderRoute('/dashboard/courses?tab=active');

    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe(
      `?next=${encodeURIComponent('/dashboard/courses?tab=active')}`,
    );
  });

  it('renders the area for a signed-in student', async () => {
    mockApi(signedInAs(STUDENT));
    renderRoute('/dashboard/courses');

    expect(await screen.findByRole('heading', { name: 'My courses' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: `${STUDENT.name} account menu` }),
    ).toBeInTheDocument();
  });

  it('shows the verify-email banner to unverified users', async () => {
    mockApi(signedInAs({ ...STUDENT, emailVerified: false }));
    renderRoute('/dashboard');

    expect(
      await screen.findByRole('heading', { name: 'Please verify your email' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeInTheDocument();
  });
});

describe('RequireAdmin', () => {
  it('shows students a not-found page instead of the admin area', async () => {
    mockApi(signedInAs(STUDENT));
    renderRoute('/admin/students');

    expect(await screen.findByText("We couldn't find that page")).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Admin navigation' })).not.toBeInTheDocument();
  });

  it('sends anonymous visitors to login', async () => {
    mockApi(signedInAs(null));
    const { router } = renderRoute('/admin');

    await screen.findByRole('heading', { name: 'Log in' });
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/admin')}`);
  });

  it('lets admins in', async () => {
    mockApi(signedInAs(ADMIN));
    renderRoute('/admin/courses');

    expect(await screen.findByRole('heading', { name: 'Courses' })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Admin navigation' }).length).toBeGreaterThan(
      0,
    );
  });
});

describe('RedirectIfAuthenticated', () => {
  it('sends a signed-in user from /login to the safe next path', async () => {
    mockApi(signedInAs(STUDENT));
    const { router } = renderRoute('/login?next=%2Fdashboard%2Fpurchases');

    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard/purchases'));
  });

  it.each(['//evil.com', 'https://evil.com', 'javascript:alert(1)'])(
    'ignores the unsafe next %s and goes to the dashboard',
    async (next) => {
      mockApi(signedInAs(STUDENT));
      const { router } = renderRoute(`/login?next=${encodeURIComponent(next)}`);

      await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'));
    },
  );

  it('sends admins to the admin area by default', async () => {
    mockApi(signedInAs(ADMIN));
    const { router } = renderRoute('/register');

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'));
  });
});
