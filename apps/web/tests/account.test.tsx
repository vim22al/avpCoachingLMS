import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiErrorResponse, mockApi, signedInAs, STUDENT } from './helpers/api';
import { renderRoute } from './helpers/render';

const SESSIONS = [
  {
    id: 'session-current',
    deviceLabel: 'Firefox on Linux',
    ipApprox: '203.0.113.x',
    createdAt: '2026-10-20T09:00:00.000Z',
    lastSeenAt: '2026-10-26T09:00:00.000Z',
    current: true,
  },
  {
    id: 'session-other',
    deviceLabel: 'Safari on iPhone',
    ipApprox: null,
    createdAt: '2026-10-18T09:00:00.000Z',
    lastSeenAt: '2026-10-25T09:00:00.000Z',
    current: false,
  },
];

const DEVICES = [
  {
    id: 'device-current',
    label: 'Firefox on Linux',
    firstSeenAt: '2026-10-01T09:00:00.000Z',
    lastSeenAt: '2026-10-26T09:00:00.000Z',
    activeSessions: 1,
    current: true,
  },
  {
    id: 'device-other',
    label: 'Safari on iPhone',
    firstSeenAt: '2026-10-02T09:00:00.000Z',
    lastSeenAt: '2026-10-25T09:00:00.000Z',
    activeSessions: 1,
    current: false,
  },
];

describe('Devices & sessions page', () => {
  it('lists sessions, marks this device and revokes another session', async () => {
    let sessions = SESSIONS;
    const api = mockApi({
      ...signedInAs(STUDENT),
      'GET /me/sessions': () => ({ body: { data: sessions } }),
      'GET /me/devices': { body: { data: DEVICES } },
      'DELETE /me/sessions/session-other': () => {
        sessions = SESSIONS.filter((session) => session.id !== 'session-other');
        return { status: 204 };
      },
    });
    renderRoute('/dashboard/sessions');

    // The mobile card list mirrors the table, so check one of them.
    const table = await screen.findByRole('table', { name: 'Active sessions' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByText('This device')).toBeInTheDocument();
    expect(within(rows[1]!).queryByRole('button')).not.toBeInTheDocument();

    await userEvent.click(within(rows[2]!).getByRole('button', { name: /^Sign out Safari/ }));

    expect(await screen.findByText('Session signed out')).toBeInTheDocument();
    expect(api.callsTo('DELETE', '/me/sessions/session-other')).toHaveLength(1);
    await waitFor(() =>
      expect(
        within(screen.getByRole('table', { name: 'Active sessions' })).queryByText(
          'Safari on iPhone',
        ),
      ).not.toBeInTheDocument(),
    );
  });

  it('lists signed-in devices and removes another one', async () => {
    const api = mockApi({
      ...signedInAs(STUDENT),
      'GET /me/sessions': { body: { data: SESSIONS } },
      'GET /me/devices': { body: { data: DEVICES } },
      'DELETE /me/devices/device-other': { status: 204 },
    });
    renderRoute('/dashboard/sessions');

    const table = await screen.findByRole('table', { name: 'Devices' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).queryByRole('button')).not.toBeInTheDocument();

    await userEvent.click(
      within(rows[2]!).getByRole('button', { name: 'Remove device Safari on iPhone' }),
    );

    expect(await screen.findByText('Device signed out')).toBeInTheDocument();
    expect(api.callsTo('DELETE', '/me/devices/device-other')).toHaveLength(1);
  });

  it('shows an error with a retry when the device list fails to load', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /me/sessions': { body: { data: SESSIONS } },
      'GET /me/devices': () => apiErrorResponse(500, 'INTERNAL_ERROR', 'Something went wrong'),
    });
    renderRoute('/dashboard/sessions');

    expect(await screen.findByText("We couldn't load your devices.")).toBeInTheDocument();
  });
});

const PROFILE = { ...STUDENT, phone: '+91 98765 43210' };

describe('Account settings page', () => {
  it('shows the saved phone and saves the profile', async () => {
    const api = mockApi({
      ...signedInAs(STUDENT),
      'GET /me/profile': { body: { data: { user: PROFILE } } },
      'PATCH /me/profile': ({ body }) => ({
        body: { data: { user: { ...PROFILE, ...(body as object) } } },
      }),
    });
    renderRoute('/dashboard/profile');

    expect(await screen.findByLabelText(/^Phone/)).toHaveValue('+91 98765 43210');
    const name = screen.getByLabelText(/^Full name/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Asha Kumari');
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(await screen.findByText('Profile saved')).toBeInTheDocument();
    // The phone on file is in the field, so saving keeps it.
    expect(api.callsTo('PATCH', '/me/profile')[0]?.body).toEqual({
      name: 'Asha Kumari',
      phone: '+91 98765 43210',
    });
    expect(screen.getByRole('button', { name: 'Asha Kumari account menu' })).toBeInTheDocument();
  });

  it('clears the phone when the field is emptied', async () => {
    const api = mockApi({
      ...signedInAs(STUDENT),
      'GET /me/profile': { body: { data: { user: PROFILE } } },
      'PATCH /me/profile': { body: { data: { user: { ...PROFILE, phone: null } } } },
    });
    renderRoute('/dashboard/profile');

    await userEvent.clear(await screen.findByLabelText(/^Phone/));
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(await screen.findByText('Profile saved')).toBeInTheDocument();
    expect(api.callsTo('PATCH', '/me/profile')[0]?.body).toEqual({
      name: STUDENT.name,
      phone: null,
    });
  });

  it('switches announcement emails off and back on', async () => {
    const api = mockApi({
      ...signedInAs(STUDENT),
      'GET /me/profile': { body: { data: { user: { ...PROFILE, announcementEmails: true } } } },
      'PATCH /me/profile': ({ body }) => ({
        body: { data: { user: { ...PROFILE, ...(body as object) } } },
      }),
    });
    renderRoute('/dashboard/profile');

    const toggle = await screen.findByRole('switch', { name: /^Announcement emails/ });
    expect(toggle).toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/Receipts, password resets and access reminders/);
    await userEvent.click(toggle);

    expect(
      await screen.findByText('You will no longer get announcement emails'),
    ).toBeInTheDocument();
    expect(api.callsTo('PATCH', '/me/profile')[0]?.body).toEqual({ announcementEmails: false });
    await waitFor(() => expect(toggle).not.toBeChecked());

    await userEvent.click(toggle);
    expect(await screen.findByText('Announcement emails switched on')).toBeInTheDocument();
    expect(api.callsTo('PATCH', '/me/profile')[1]?.body).toEqual({ announcementEmails: true });
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it('shows a server error on a field the form has no input for', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /me/profile': { body: { data: { user: PROFILE } } },
      'PATCH /me/profile': () =>
        apiErrorResponse(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: [{ path: '', message: 'Nothing to update' }],
        }),
    });
    renderRoute('/dashboard/profile');

    await screen.findByLabelText(/^Phone/);
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing to update');
  });

  it('shows a wrong current password next to the field and focuses it', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      'GET /me/profile': { body: { data: { user: PROFILE } } },
      // The real contract (docs/API.md §3): 400 VALIDATION_ERROR on `currentPassword`.
      'POST /me/password': () =>
        apiErrorResponse(400, 'VALIDATION_ERROR', 'Request validation failed', {
          details: [{ path: 'currentPassword', message: 'Current password is incorrect' }],
        }),
    });
    renderRoute('/dashboard/profile');

    await userEvent.type(await screen.findByLabelText(/^Current password/), 'not-my-password');
    await userEvent.type(screen.getByLabelText(/^New password/), 'a-brand-new-passphrase');
    await userEvent.type(screen.getByLabelText(/^Confirm new password/), 'a-brand-new-passphrase');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    const current = screen.getByLabelText(/^Current password/);
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
    expect(current).toBeInvalid();
    expect(current).toHaveAccessibleDescription('Current password is incorrect');
    await waitFor(() => expect(current).toHaveFocus());
  });
});
