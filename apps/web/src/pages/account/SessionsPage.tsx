import type { DeviceListItem, SessionListItem } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/ErrorState';
import { Table, type TableColumn } from '../../components/ui/Table';
import { fetchDevices, fetchSessions, revokeDevice, revokeSession } from '../../features/auth/api';
import { authKeys } from '../../features/auth/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { formatDateTime } from '../../lib/dates';
import { errorMessage } from '../../lib/form-errors';

function useRevoke(revoke: (id: string) => Promise<void>, successTitle: string) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: revoke,
    onSuccess: () => {
      toast({ variant: 'success', title: successTitle });
    },
    onError: (error) =>
      toast({ variant: 'error', title: 'Could not sign it out', description: errorMessage(error) }),
    // Sessions and devices change together, so refresh both either way.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: authKeys.sessions });
      void queryClient.invalidateQueries({ queryKey: authKeys.devices });
    },
  });
}

function ThisDevice() {
  return <Badge variant="primary">This device</Badge>;
}

function SessionsSection() {
  const sessions = useQuery({ queryKey: authKeys.sessions, queryFn: fetchSessions });
  const revoke = useRevoke(revokeSession, 'Session signed out');

  const columns: TableColumn<SessionListItem>[] = [
    {
      key: 'deviceLabel',
      header: 'Device',
      render: (row) => (
        <span className="inline-flex flex-wrap items-center justify-end gap-2 md:justify-start">
          <span className="font-medium">{row.deviceLabel}</span>
          {row.current && <ThisDevice />}
        </span>
      ),
    },
    { key: 'ipApprox', header: 'Approx. IP', render: (row) => row.ipApprox ?? '—' },
    { key: 'createdAt', header: 'Signed in', render: (row) => formatDateTime(row.createdAt) },
    { key: 'lastSeenAt', header: 'Last active', render: (row) => formatDateTime(row.lastSeenAt) },
    {
      key: 'actions',
      header: 'Actions',
      className: 'md:text-right',
      render: (row) =>
        row.current ? (
          <span className="text-muted">Current session</span>
        ) : (
          <Button
            variant="secondary"
            loading={revoke.isPending && revoke.variables === row.id}
            disabled={revoke.isPending}
            onClick={() => revoke.mutate(row.id)}
            aria-label={`Sign out ${row.deviceLabel}, last active ${formatDateTime(row.lastSeenAt)}`}
          >
            Sign out
          </Button>
        ),
    },
  ];

  return (
    <section aria-labelledby="sessions-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="sessions-heading" className="text-lg font-semibold text-ink">
          Active sessions
        </h2>
        <p className="mt-1 text-sm text-muted">
          Every browser or app where you're logged in. Sign out any you don't recognise, then change
          your password.
        </p>
      </div>
      {sessions.isError ? (
        <ErrorState
          message="We couldn't load your sessions."
          onRetry={() => void sessions.refetch()}
        />
      ) : (
        <Table
          caption="Active sessions"
          columns={columns}
          rows={sessions.data ?? []}
          getRowKey={(row) => row.id}
          loading={sessions.isPending}
          emptyTitle="No active sessions"
        />
      )}
    </section>
  );
}

/** The signed-in devices that count towards the device limit (GET /me/devices). */
function DevicesSection() {
  const devices = useQuery({ queryKey: authKeys.devices, queryFn: fetchDevices });
  const revoke = useRevoke(revokeDevice, 'Device signed out');

  const columns: TableColumn<DeviceListItem>[] = [
    {
      key: 'label',
      header: 'Device',
      render: (row) => (
        <span className="inline-flex flex-wrap items-center justify-end gap-2 md:justify-start">
          <span className="font-medium">{row.label}</span>
          {row.current && <ThisDevice />}
        </span>
      ),
    },
    { key: 'firstSeenAt', header: 'First seen', render: (row) => formatDateTime(row.firstSeenAt) },
    { key: 'lastSeenAt', header: 'Last active', render: (row) => formatDateTime(row.lastSeenAt) },
    { key: 'activeSessions', header: 'Sessions' },
    {
      key: 'actions',
      header: 'Actions',
      className: 'md:text-right',
      render: (row) =>
        row.current ? (
          <span className="text-muted">In use</span>
        ) : (
          <Button
            variant="secondary"
            loading={revoke.isPending && revoke.variables === row.id}
            disabled={revoke.isPending}
            onClick={() => revoke.mutate(row.id)}
            aria-label={`Remove device ${row.label}`}
          >
            Remove
          </Button>
        ),
    },
  ];

  return (
    <section aria-labelledby="devices-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="devices-heading" className="text-lg font-semibold text-ink">
          Devices
        </h2>
        <p className="mt-1 text-sm text-muted">
          Your account can be used on a limited number of devices. Removing one signs it out and
          frees its place.
        </p>
      </div>
      {devices.isError ? (
        <ErrorState
          message="We couldn't load your devices."
          onRetry={() => void devices.refetch()}
        />
      ) : (
        <Table
          caption="Devices"
          columns={columns}
          rows={devices.data ?? []}
          getRowKey={(row) => row.id}
          loading={devices.isPending}
          emptyTitle="No devices"
        />
      )}
    </section>
  );
}

export function SessionsPage() {
  usePageTitle('Devices & sessions');
  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-2xl font-bold text-ink">Devices &amp; sessions</h1>
      <DevicesSection />
      <SessionsSection />
    </div>
  );
}
