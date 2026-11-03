import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, mockApi, signedInAs, STUDENT } from './helpers/api';
import { renderRoute } from './helpers/render';

describe('application routes', () => {
  it('renders the home page inside the public layout', async () => {
    mockApi();
    renderRoute('/');

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Main' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute(
      'href',
      '#main-content',
    );
    expect(document.title).toBe('AVP Learning');
  });

  it('shows a friendly 404 for unknown public URLs', async () => {
    mockApi();
    renderRoute('/this-page-does-not-exist');

    expect(await screen.findByText("We couldn't find that page")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to home page' })).toHaveAttribute('href', '/');
  });

  it('lazy-loads the admin dashboard layout', async () => {
    mockApi(signedInAs(ADMIN));
    renderRoute('/admin/courses');

    expect(await screen.findByRole('heading', { name: 'Courses' })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Admin navigation' }).length).toBeGreaterThan(
      0,
    );
  });

  it('sets a unique page title per route', async () => {
    mockApi(signedInAs(STUDENT));
    renderRoute('/dashboard/profile');

    await screen.findByRole('heading', { name: 'Account settings' });
    expect(document.title).toBe('Account settings | AVP Learning');
  });
});
