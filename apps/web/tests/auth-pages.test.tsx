import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiErrorResponse, mockApi, signedInAs, STUDENT, TEST_CSRF_TOKEN } from './helpers/api';
import { renderRoute } from './helpers/render';

const VALID_TOKEN = 'A'.repeat(43);

async function fillLogin(email = 'asha@example.com', password = 'wrong-password') {
  await userEvent.type(await screen.findByLabelText(/^Email/), email);
  await userEvent.type(screen.getByLabelText(/^Password/), password);
  await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
}

describe('Login page', () => {
  it('shows the generic error for bad credentials', async () => {
    const api = mockApi({
      'POST /auth/login': () =>
        apiErrorResponse(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.'),
    });
    renderRoute('/login');

    await fillLogin();

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.');
    const [call] = api.callsTo('POST', '/auth/login');
    expect(call?.body).toEqual({ email: 'asha@example.com', password: 'wrong-password' });
    expect(call?.headers.get('X-CSRF-Token')).toBe(TEST_CSRF_TOKEN);
  });

  it('validates on the client before calling the API', async () => {
    const api = mockApi();
    renderRoute('/login');

    await userEvent.click(await screen.findByRole('button', { name: 'Log in' }));

    expect(screen.getByLabelText(/^Email/)).toBeInvalid();
    // Focus moves to the first invalid field, so its error is announced.
    await waitFor(() => expect(screen.getByLabelText(/^Email/)).toHaveFocus());
    expect(screen.getByLabelText(/^Password/)).toHaveAccessibleDescription('Password is required');
    expect(api.callsTo('POST', '/auth/login')).toHaveLength(0);
  });

  it('lists signed-in devices and links to device reset at the device limit', async () => {
    mockApi({
      'POST /auth/login': () =>
        apiErrorResponse(403, 'DEVICE_LIMIT_REACHED', 'Device limit reached', {
          devices: [
            { label: 'Chrome on Windows', lastSeenAt: '2026-10-25T10:00:00.000Z' },
            { label: 'Safari on iPhone', lastSeenAt: '2026-10-24T08:30:00.000Z' },
          ],
        }),
    });
    renderRoute('/login');

    await fillLogin('asha@example.com', 'correct-password');

    const devices = await screen.findByRole('list', { name: 'Signed-in devices' });
    expect(within(devices).getByText('Chrome on Windows')).toBeInTheDocument();
    expect(within(devices).getByText('Safari on iPhone')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Email me a sign-out link' })).toHaveAttribute(
      'href',
      '/device-reset',
    );
  });

  it('goes to the safe next path after logging in', async () => {
    let signedIn = false;
    mockApi({
      'GET /auth/me': () => ({ body: { data: { user: signedIn ? STUDENT : null } } }),
      'POST /auth/login': () => {
        signedIn = true;
        return { body: { data: { user: STUDENT } } };
      },
    });
    const { router } = renderRoute('/login?next=%2Fdashboard%2Fpurchases');

    await fillLogin('asha@example.com', 'correct-password');

    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard/purchases'));
    expect(await screen.findByRole('heading', { name: 'Purchases' })).toBeInTheDocument();
  });
});

describe('Register page', () => {
  async function fillRegister(name: string, email: string, password: string) {
    if (name) await userEvent.type(await screen.findByLabelText(/^Full name/), name);
    if (email) await userEvent.type(screen.getByLabelText(/^Email/), email);
    if (password) await userEvent.type(screen.getByLabelText(/^Password/), password);
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
  }

  it('shows field errors from client-side validation', async () => {
    const api = mockApi();
    renderRoute('/register');
    await screen.findByLabelText(/^Full name/);

    await fillRegister('', 'not-an-email', 'short');

    expect(screen.getByLabelText(/^Full name/)).toBeInvalid();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Password must be at least 10 characters')).toBeInTheDocument();
    expect(api.callsTo('POST', '/auth/register')).toHaveLength(0);
  });

  it('shows field errors from a VALIDATION_ERROR response', async () => {
    mockApi({
      'POST /auth/register': () =>
        apiErrorResponse(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: [{ path: 'password', message: 'This password is too common' }],
        }),
    });
    renderRoute('/register');

    await fillRegister('Asha', 'asha@example.com', 'a-fine-passphrase');

    expect(await screen.findByText('This password is too common')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Password/)).toBeInvalid();
    await waitFor(() => expect(screen.getByLabelText(/^Password/)).toHaveFocus());
  });

  it('explains an already registered email and links to login', async () => {
    mockApi({
      'POST /auth/register': () =>
        apiErrorResponse(
          409,
          'CONFLICT',
          'An account with this email is already registered. Log in or reset your password.',
        ),
    });
    renderRoute('/register');

    await fillRegister('Asha', 'asha@example.com', 'a-fine-passphrase');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This email is already registered');
    expect(within(alert).getByRole('link', { name: 'Log in instead' })).toHaveAttribute(
      'href',
      '/login',
    );
  });

  it('asks the new user to check their email', async () => {
    const api = mockApi({
      'POST /auth/register': { status: 201, body: { data: { user: STUDENT } } },
    });
    renderRoute('/register');

    await fillRegister('Asha Student', 'Asha@Example.com ', 'a-fine-passphrase');

    const heading = await screen.findByRole('heading', { name: 'Check your email' });
    // The form it replaces had focus; the result takes it.
    await waitFor(() => expect(heading).toHaveFocus());
    expect(api.callsTo('POST', '/auth/register')[0]?.body).toEqual({
      name: 'Asha Student',
      email: 'asha@example.com',
      password: 'a-fine-passphrase',
    });
  });
});

describe('Verify email page', () => {
  it('removes the token from the URL and posts it exactly once', async () => {
    const api = mockApi({ 'POST /auth/verify-email': { status: 204 } });
    // Emailed links carry the token in the fragment, which never reaches server logs.
    const { router } = renderRoute(`/verify-email#token=${VALID_TOKEN}`);

    expect(await screen.findByRole('heading', { name: 'Email verified' })).toBeInTheDocument();
    expect(router.state.location.hash).toBe('');
    expect(router.state.location.search).toBe('');
    expect(api.callsTo('POST', '/auth/verify-email')).toHaveLength(1);
    expect(api.callsTo('POST', '/auth/verify-email')[0]?.body).toEqual({ token: VALID_TOKEN });
  });

  it('offers a new link to a signed-in user when the token has expired', async () => {
    mockApi({
      ...signedInAs({ ...STUDENT, emailVerified: false }),
      'POST /auth/verify-email': () =>
        apiErrorResponse(400, 'INVALID_TOKEN', 'This link is invalid or has expired'),
    });
    renderRoute(`/verify-email#token=${VALID_TOKEN}`);

    expect(
      await screen.findByRole('heading', { name: 'Link invalid or expired' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Resend verification email' }),
    ).toBeInTheDocument();
  });
});

describe('Account recovery links', () => {
  it('still accepts an older ?token= link and strips it from the URL', async () => {
    const api = mockApi({ 'POST /auth/verify-email': { status: 204 } });
    const { router } = renderRoute(`/verify-email?token=${VALID_TOKEN}`);

    expect(await screen.findByRole('heading', { name: 'Email verified' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('');
    expect(api.callsTo('POST', '/auth/verify-email')[0]?.body).toEqual({ token: VALID_TOKEN });
  });

  it('keeps another signed-in user signed in after resetting a password from a link', async () => {
    // B is signed in on this browser; A opens their own reset link. The server only ends A's
    // sessions, so B must still show as signed in.
    const api = mockApi({
      ...signedInAs(STUDENT),
      'POST /auth/reset-password': { status: 204 },
    });
    renderRoute(`/reset-password#token=${VALID_TOKEN}`);

    await userEvent.type(await screen.findByLabelText(/^New password/), 'a-brand-new-passphrase');
    await userEvent.type(screen.getByLabelText(/^Confirm new password/), 'a-brand-new-passphrase');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    const heading = await screen.findByRole('heading', { name: 'Password changed' });
    await waitFor(() => expect(heading).toHaveFocus());
    await waitFor(() => expect(api.callsTo('GET', '/auth/me').length).toBeGreaterThanOrEqual(2));
    expect(
      screen.getByRole('button', { name: `${STUDENT.name} account menu` }),
    ).toBeInTheDocument();
  });

  it('shows the user as signed out when the reset ended this browser session', async () => {
    let signedIn = true;
    mockApi({
      'GET /auth/me': () => ({ body: { data: { user: signedIn ? STUDENT : null } } }),
      'POST /auth/device-reset/confirm': () => {
        signedIn = false;
        return { status: 204 };
      },
    });
    renderRoute(`/device-reset#token=${VALID_TOKEN}`);

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out all devices' }));

    expect(
      await screen.findByRole('heading', { name: 'All devices signed out' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Get started' })).toBeInTheDocument();
  });
});

describe('Site header', () => {
  it('shows Log in and Get started when signed out', async () => {
    mockApi(signedInAs(null));
    renderRoute('/');

    expect(await screen.findByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Get started' })).toHaveAttribute('href', '/register');
  });

  it('opens the user menu and logs out', async () => {
    let signedIn = true;
    const api = mockApi({
      'GET /auth/me': () => ({ body: { data: { user: signedIn ? STUDENT : null } } }),
      'POST /auth/logout': () => {
        signedIn = false;
        return { status: 204 };
      },
    });
    renderRoute('/courses');

    const menuButton = await screen.findByRole('button', {
      name: `${STUDENT.name} account menu`,
    });
    await userEvent.click(menuButton);
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard');
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));

    expect(await screen.findByText('You have logged out')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(api.callsTo('POST', '/auth/logout')[0]?.headers.get('X-CSRF-Token')).toBe(
      TEST_CSRF_TOKEN,
    );
  });
});
