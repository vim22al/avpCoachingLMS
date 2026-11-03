import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ADMIN, mockApi, signedInAs } from './helpers/api';
import { adminTicket, auditLog, settings } from './helpers/admin';
import { paginated } from './helpers/courses';
import { renderRoute } from './helpers/render';

describe('admin settings', () => {
  it('checks the ranges and sends only what changed', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/settings': { body: { data: settings() } },
      'PATCH /admin/settings': { body: { data: settings({ deviceLimit: 3 }) } },
    });
    renderRoute('/admin/settings');

    const limit = await screen.findByLabelText(/^Device limit/, {}, { timeout: 5000 });
    await userEvent.clear(limit);
    await userEvent.type(limit, '25');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(
      await screen.findByText('Device limit must be a whole number from 1 to 20'),
    ).toBeInTheDocument();
    expect(api.callsTo('PATCH', '/admin/settings')).toHaveLength(0);

    await userEvent.clear(limit);
    await userEvent.type(limit, '3');
    // Only assignments still has no screens.
    expect(screen.getAllByText('Coming soon')).toHaveLength(1);
    await userEvent.click(screen.getByRole('switch', { name: /Certificates/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(await screen.findByText('Settings saved')).toBeInTheDocument();
    expect(api.callsTo('PATCH', '/admin/settings')[0]!.body).toEqual({
      deviceLimit: 3,
      features: { certificates: true },
    });
  });
});

describe('admin support inbox', () => {
  it('filters the inbox and shows contact-form senders', async () => {
    const contact = adminTicket({
      id: 'tkt-2',
      subject: 'Bulk licences?',
      category: 'CONTACT',
      user: null,
      name: 'Visitor Vik',
      email: 'vik@example.com',
    });
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/support/tickets': { body: paginated([contact], { pageSize: 20 }) },
    });
    renderRoute('/admin/support');

    expect(
      (await screen.findAllByText('vik@example.com', {}, { timeout: 5000 })).length,
    ).toBeGreaterThan(0);
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'CONTACT');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'OPEN');
    await waitFor(() => {
      const query = api.callsTo('GET', '/admin/support/tickets').at(-1)!.query;
      expect(query.get('category')).toBe('CONTACT');
      expect(query.get('status')).toBe('OPEN');
    });
  });

  it('replies (emailed by default) and changes the status', async () => {
    const ticket = adminTicket();
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/support/tickets/tkt-1': { body: { data: ticket } },
      'POST /admin/support/tickets/tkt-1/messages': {
        status: 201,
        body: { data: { ...ticket, status: 'RESOLVED' } },
      },
      'PATCH /admin/support/tickets/tkt-1': { body: { data: { ...ticket, status: 'CLOSED' } } },
    });
    renderRoute('/admin/support/tkt-1');

    const reply = await screen.findByLabelText(/^Your reply/, {}, { timeout: 5000 });
    expect(screen.getByRole('checkbox', { name: /Email the reply to/ })).toBeChecked();
    await userEvent.type(reply, 'Please clear your cache and try again.');
    await userEvent.selectOptions(screen.getByLabelText('Then set status to'), 'RESOLVED');
    await userEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    expect(await screen.findByText('Reply sent')).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/support/tickets/tkt-1/messages')[0]!.body).toEqual({
      body: 'Please clear your cache and try again.',
      notify: true,
      status: 'RESOLVED',
    });

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'CLOSED');
    await userEvent.click(screen.getByRole('button', { name: 'Update status' }));
    expect(await screen.findByText('Ticket marked closed')).toBeInTheDocument();
    expect(api.callsTo('PATCH', '/admin/support/tickets/tkt-1')[0]!.body).toEqual({
      status: 'CLOSED',
    });
    expect(
      await screen.findByText('This ticket is closed. Change its status to reply again.'),
    ).toBeInTheDocument();
  });
});

describe('admin audit log', () => {
  it('shows redacted metadata and applies filters', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      'GET /admin/audit-logs': { body: paginated([auditLog()], { pageSize: 50 }) },
    });
    renderRoute('/admin/audit-log');

    expect(
      (
        await screen.findAllByText(
          '{"reason":"Sharing account","token":"[REDACTED]"}',
          {},
          { timeout: 5000 },
        )
      ).length,
    ).toBeGreaterThan(0);
    const form = screen.getByRole('form', { name: 'Filter the audit log' });
    await userEvent.type(within(form).getByLabelText(/Action starts with/), 'user.');
    await userEvent.type(within(form).getByLabelText(/Item type/), 'User');
    await userEvent.type(within(form).getByLabelText(/^From/), '2026-10-01');
    await userEvent.click(within(form).getByRole('button', { name: 'Apply filters' }));

    await waitFor(() => {
      const query = api.callsTo('GET', '/admin/audit-logs').at(-1)!.query;
      expect(query.get('action')).toBe('user.');
      expect(query.get('entityType')).toBe('User');
      expect(query.get('from')).toBe('2026-10-01');
    });
  });
});
