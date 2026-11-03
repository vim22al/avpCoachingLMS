import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicSite } from './helpers/admin';
import { ADMIN, apiErrorResponse, mockApi, signedInAs, STUDENT } from './helpers/api';
import { paginated } from './helpers/courses';
import {
  adminCertificate,
  CERT_NUMBER,
  certificateDetail,
  myCertificate,
  verification,
} from './helpers/phase10';
import { renderRoute } from './helpers/render';

const featureSite = (certificates: boolean) => ({
  'GET /site': { body: { data: publicSite({ features: { quizzes: false, certificates } }) } },
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('student certificates', () => {
  it('lists the certificates and shows the nav item while the feature is on', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      ...featureSite(true),
      'GET /me/certificates': {
        body: {
          data: [
            myCertificate(),
            myCertificate({
              id: 'cert-2',
              certificateNumber: 'CERT-WXYZ-0000-1111-2222',
              course: { id: 'course-2', title: 'Business Writing', slug: 'business-writing' },
              revoked: true,
              revokedAt: '2026-11-02T09:00:00.000Z',
            }),
          ],
        },
      },
    });
    renderRoute('/dashboard/certificates');

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Spoken English' }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByText(CERT_NUMBER)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'View the certificate for Spoken English' }),
    ).toHaveAttribute('href', '/dashboard/certificates/cert-1');
    const revoked = screen.getByRole('heading', {
      level: 2,
      name: 'Business Writing',
    }).parentElement!;
    expect(within(revoked).getByText('Revoked')).toBeInTheDocument();
    const nav = screen.getAllByRole('navigation', { name: 'My learning navigation' })[0]!;
    await waitFor(() =>
      expect(within(nav).getByRole('link', { name: 'Certificates' })).toHaveAttribute(
        'href',
        '/dashboard/certificates',
      ),
    );
  });

  it('hides the nav item and explains when the feature is off', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      ...featureSite(false),
      'GET /me/certificates': apiErrorResponse(404, 'NOT_FOUND', 'Not found'),
    });
    renderRoute('/dashboard/certificates');

    expect(
      await screen.findByText('Certificates aren’t available', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    const nav = screen.getAllByRole('navigation', { name: 'My learning navigation' })[0]!;
    expect(within(nav).getByRole('link', { name: 'Purchases' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Certificates' })).toBeNull();
  });

  it('shows an empty state before any certificate is earned', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      ...featureSite(true),
      'GET /me/certificates': { body: { data: [] } },
    });
    renderRoute('/dashboard/certificates');

    expect(
      await screen.findByText('No certificates yet', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to my courses' })).toHaveAttribute(
      'href',
      '/dashboard/courses',
    );
  });

  it('shows a printable certificate with its verification link', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    mockApi({
      ...signedInAs(STUDENT),
      ...featureSite(true),
      'GET /me/certificates/cert-1': { body: { data: certificateDetail() } },
    });
    renderRoute('/dashboard/certificates/cert-1');

    const sheet = await screen.findByRole(
      'article',
      { name: 'Certificate of completion' },
      { timeout: 5000 },
    );
    expect(sheet).toHaveTextContent('Asha Student');
    expect(sheet).toHaveTextContent('Spoken English');
    expect(sheet).toHaveTextContent('Sunrise Academy');
    expect(sheet).toHaveTextContent(CERT_NUMBER);
    expect(sheet).toHaveTextContent(`${window.location.origin}/verify/${CERT_NUMBER}`);
    await userEvent.click(screen.getByRole('button', { name: 'Print / Save as PDF' }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('marks a revoked certificate and offers no print button', async () => {
    mockApi({
      ...signedInAs(STUDENT),
      ...featureSite(true),
      'GET /me/certificates/cert-1': {
        body: { data: certificateDetail({ revoked: true, revokedAt: '2026-11-02T09:00:00.000Z' }) },
      },
    });
    renderRoute('/dashboard/certificates/cert-1');

    expect(
      await screen.findByText('This certificate was revoked', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Print / Save as PDF' })).toBeNull();
  });
});

describe('public certificate verification', () => {
  it('confirms a valid certificate (the number is normalised to upper case)', async () => {
    const api = mockApi({
      [`GET /certificates/${CERT_NUMBER}`]: { body: { data: verification() } },
    });
    renderRoute(`/verify/${CERT_NUMBER.toLowerCase()}`);

    const result = await screen.findByRole(
      'region',
      { name: 'Valid certificate' },
      { timeout: 5000 },
    );
    expect(result).toHaveTextContent('Asha Student');
    expect(result).toHaveTextContent('Spoken English');
    expect(api.callsTo('GET', `/certificates/${CERT_NUMBER}`)).toHaveLength(1);
  });

  it('says when a certificate has been revoked', async () => {
    mockApi({
      [`GET /certificates/${CERT_NUMBER}`]: {
        body: { data: verification({ valid: false, revoked: true }) },
      },
    });
    renderRoute(`/verify/${CERT_NUMBER}`);

    const result = await screen.findByRole(
      'region',
      { name: 'This certificate has been revoked' },
      { timeout: 5000 },
    );
    expect(result).toHaveTextContent('no longer counts as proof of completion');
  });

  it('reports an unknown number, and checks the form before looking one up', async () => {
    const other = 'CERT-0000-1111-2222-3333';
    const api = mockApi({
      [`GET /certificates/${other}`]: apiErrorResponse(404, 'NOT_FOUND', 'Not found'),
    });
    const { router } = renderRoute('/verify');

    const input = await screen.findByLabelText('Certificate number', {}, { timeout: 5000 });
    await userEvent.type(input, 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(input).toHaveAccessibleDescription(/Enter the number printed on the certificate/);
    expect(router.state.location.pathname).toBe('/verify');

    await userEvent.clear(input);
    await userEvent.type(input, other.toLowerCase());
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('region', { name: 'No certificate found' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/verify/${other}`);
    expect(api.callsTo('GET', `/certificates/${other}`)).toHaveLength(1);
  });
});

describe('admin certificates', () => {
  it('lists certificates, filters by state and revokes one with a reason', async () => {
    const api = mockApi({
      ...signedInAs(ADMIN),
      ...featureSite(true),
      'GET /admin/certificates': {
        body: paginated(
          [
            adminCertificate(),
            adminCertificate({
              id: 'cert-2',
              certificateNumber: 'CERT-WXYZ-0000-1111-2222',
              revokedAt: '2026-11-02T09:00:00.000Z',
              revokedReason: 'Shared account',
              revokedBy: { id: 'user-admin', name: 'Ravi Admin' },
            }),
          ],
          { pageSize: 20 },
        ),
      },
      'POST /admin/certificates/cert-1/revoke': {
        body: { data: adminCertificate({ revokedAt: '2026-11-03T09:00:00.000Z' }) },
      },
    });
    const { router } = renderRoute('/admin/certificates');

    const table = await screen.findByRole('table', { name: 'Certificates' }, { timeout: 5000 });
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]!).getByRole('link', { name: CERT_NUMBER })).toHaveAttribute(
      'href',
      `/verify/${CERT_NUMBER}`,
    );
    expect(rows[1]).toHaveTextContent('Valid');
    expect(rows[2]).toHaveTextContent(/Revoked.*by Ravi Admin — Shared account/);
    expect(
      within(rows[2]!).queryByRole('button', { name: /Revoke certificate/ }),
    ).not.toBeInTheDocument();
    const nav = screen.getAllByRole('navigation', { name: 'Admin navigation' })[0]!;
    await waitFor(() =>
      expect(within(nav).getByRole('link', { name: 'Certificates' })).toBeInTheDocument(),
    );

    await userEvent.selectOptions(screen.getByLabelText('Status'), 'revoked');
    await waitFor(() =>
      expect(api.callsTo('GET', '/admin/certificates').at(-1)!.query.get('state')).toBe('revoked'),
    );
    expect(router.state.location.search).toBe('?state=revoked');

    await userEvent.click(
      within(rows[1]!).getByRole('button', { name: `Revoke certificate ${CERT_NUMBER}` }),
    );
    const dialog = screen.getByRole('alertdialog', { name: 'Revoke this certificate?' });
    const reason = within(dialog).getByLabelText(/^Reason/);
    await userEvent.type(reason, 'no');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke certificate' }));
    expect(reason).toHaveAccessibleDescription(/Give a short reason/);
    expect(api.callsTo('POST', '/admin/certificates/cert-1/revoke')).toHaveLength(0);

    await userEvent.type(reason, 't earned');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke certificate' }));
    expect(await screen.findByText(`Certificate ${CERT_NUMBER} revoked`)).toBeInTheDocument();
    expect(api.callsTo('POST', '/admin/certificates/cert-1/revoke')[0]!.body).toEqual({
      reason: 'not earned',
    });
  });

  it('explains when the feature is switched off and hides the nav item', async () => {
    mockApi({
      ...signedInAs(ADMIN),
      ...featureSite(false),
      'GET /admin/certificates': apiErrorResponse(404, 'NOT_FOUND', 'Not found'),
    });
    renderRoute('/admin/certificates');

    expect(
      await screen.findByText('Certificates are switched off', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open settings' })).toHaveAttribute(
      'href',
      '/admin/settings',
    );
    const nav = screen.getAllByRole('navigation', { name: 'Admin navigation' })[0]!;
    expect(within(nav).getByRole('link', { name: 'Announcements' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Certificates' })).toBeNull();
  });
});
