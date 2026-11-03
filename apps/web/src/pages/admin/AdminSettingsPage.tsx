import type { AdminSettings, FeatureFlags, UpdateAdminSettingsRequest } from '@avp/shared';
import {
  COMPLETION_THRESHOLD_MAX,
  COMPLETION_THRESHOLD_MIN,
  DEVICE_LIMIT_MAX,
  DEVICE_LIMIT_MIN,
} from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  adminSettingsKeys,
  fetchAdminSettings,
  updateAdminSettings,
} from '../../features/admin-settings/api';
import { siteKeys } from '../../features/site/query-keys';
import { useFocusFirstInvalid } from '../../hooks/useFocusFirstInvalid';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard';
import { apiFieldErrors, formLevelError, type FieldErrors } from '../../lib/form-errors';

const SHOWN_FIELDS = ['deviceLimit', 'completionThresholdPercent'];

const FEATURES: {
  key: keyof FeatureFlags;
  label: string;
  description: string;
  /** The feature's screens are not built yet: switching it on has no visible effect. */
  comingSoon?: boolean;
}[] = [
  {
    key: 'quizzes',
    label: 'Quizzes',
    description:
      'Multiple-choice quizzes inside courses, graded on the server. Add them from a lesson in the curriculum builder.',
  },
  {
    key: 'certificates',
    label: 'Certificates',
    description:
      'Certificates for students who complete a course, with a public verification page.',
  },
  {
    key: 'assignments',
    label: 'Assignments',
    description: 'Work students hand in for review.',
    comingSoon: true,
  },
];

interface Values {
  deviceLimit: string;
  completionThresholdPercent: string;
  revokeEnrollmentOnFullRefund: boolean;
  features: FeatureFlags;
}

const toValues = (settings: AdminSettings): Values => ({
  deviceLimit: String(settings.deviceLimit),
  completionThresholdPercent: String(settings.completionThresholdPercent),
  revokeEnrollmentOnFullRefund: settings.revokeEnrollmentOnFullRefund,
  features: settings.features,
});

function wholeNumberIn(text: string, min: number, max: number, label: string): string | undefined {
  const value = Number(text.trim());
  if (text.trim() === '' || !Number.isInteger(value) || value < min || value > max) {
    return `${label} must be a whole number from ${min} to ${max}`;
  }
  return undefined;
}

/** The fields that differ from the saved settings, or the problems found. */
function settingsChanges(
  saved: AdminSettings,
  values: Values,
): { ok: true; body: UpdateAdminSettingsRequest } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const deviceProblem = wholeNumberIn(
    values.deviceLimit,
    DEVICE_LIMIT_MIN,
    DEVICE_LIMIT_MAX,
    'Device limit',
  );
  const thresholdProblem = wholeNumberIn(
    values.completionThresholdPercent,
    COMPLETION_THRESHOLD_MIN,
    COMPLETION_THRESHOLD_MAX,
    'Completion threshold',
  );
  if (deviceProblem) errors.deviceLimit = deviceProblem;
  if (thresholdProblem) errors.completionThresholdPercent = thresholdProblem;
  if (deviceProblem || thresholdProblem) return { ok: false, errors };

  const body: UpdateAdminSettingsRequest = {};
  const deviceLimit = Number(values.deviceLimit);
  const threshold = Number(values.completionThresholdPercent);
  if (deviceLimit !== saved.deviceLimit) body.deviceLimit = deviceLimit;
  if (threshold !== saved.completionThresholdPercent) body.completionThresholdPercent = threshold;
  if (values.revokeEnrollmentOnFullRefund !== saved.revokeEnrollmentOnFullRefund) {
    body.revokeEnrollmentOnFullRefund = values.revokeEnrollmentOnFullRefund;
  }
  const features = Object.fromEntries(
    FEATURES.filter(({ key }) => values.features[key] !== saved.features[key]).map(({ key }) => [
      key,
      values.features[key],
    ]),
  );
  if (Object.keys(features).length > 0) body.features = features;
  return { ok: true, body };
}

function Toggle({
  checked,
  onChange,
  label,
  description,
  badge,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        role="switch"
        className="mt-1 size-4 shrink-0 accent-primary"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="flex flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
          {label}
          {badge}
        </span>
        <span className="text-sm text-muted">{description}</span>
      </span>
    </label>
  );
}

function SettingsForm({ settings }: { settings: AdminSettings }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();
  const [saved, setSaved] = useState(settings);
  const [values, setValues] = useState(() => toValues(settings));
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});

  const dirty = JSON.stringify(toValues(saved)) !== JSON.stringify(values);
  const leaveGuard = useUnsavedChangesGuard(dirty);

  const save = useMutation({
    mutationFn: updateAdminSettings,
    onSuccess: (updated) => {
      queryClient.setQueryData(adminSettingsKeys.settings, updated);
      setSaved(updated);
      setValues(toValues(updated));
      // The public site settings carry the feature flags that show or hide quiz/certificate UI.
      void queryClient.invalidateQueries({ queryKey: siteKeys.site });
      toast({ variant: 'success', title: 'Settings saved' });
    },
  });

  const errors: FieldErrors = { ...apiFieldErrors(save.error), ...clientErrors };
  const formError = formLevelError(save.error, SHOWN_FIELDS);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = settingsChanges(saved, values);
    if (!result.ok) {
      save.reset();
      setClientErrors(result.errors);
      focusFirstInvalid();
      return;
    }
    setClientErrors({});
    if (Object.keys(result.body).length === 0) return;
    save.mutate(result.body);
  };

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="flex max-w-3xl flex-col gap-6">
      {leaveGuard}
      {formError && <Alert variant="error">{formError}</Alert>}

      <Card>
        <CardHeader>
          <CardTitle>Devices</CardTitle>
          <CardDescription>
            How many devices a student can be signed in on at once. Signing in on one more asks them
            to sign out elsewhere first. Lowering the limit doesn’t sign anyone out; it applies at
            their next sign-in.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Field
            label="Device limit"
            required
            hint={`${DEVICE_LIMIT_MIN} to ${DEVICE_LIMIT_MAX}.`}
            error={errors.deviceLimit}
            className="sm:w-48"
          >
            {(field) => (
              <Input
                {...field}
                type="number"
                inputMode="numeric"
                min={DEVICE_LIMIT_MIN}
                max={DEVICE_LIMIT_MAX}
                value={values.deviceLimit}
                onChange={(event) =>
                  setValues((current) => ({ ...current, deviceLimit: event.target.value }))
                }
              />
            )}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Progress</CardTitle>
          <CardDescription>
            How much of a video a student must watch before the lesson counts as complete. Changing
            it doesn’t undo lessons already completed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Field
            label="Completion threshold (%)"
            required
            hint={`${COMPLETION_THRESHOLD_MIN} to ${COMPLETION_THRESHOLD_MAX}.`}
            error={errors.completionThresholdPercent}
            className="sm:w-48"
          >
            {(field) => (
              <Input
                {...field}
                type="number"
                inputMode="numeric"
                min={COMPLETION_THRESHOLD_MIN}
                max={COMPLETION_THRESHOLD_MAX}
                value={values.completionThresholdPercent}
                onChange={(event) =>
                  setValues((current) => ({
                    ...current,
                    completionThresholdPercent: event.target.value,
                  }))
                }
              />
            )}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Refunds</CardTitle>
          <CardDescription>
            What happens to course access when a refund request doesn’t say (the refund dialog
            always lets you choose).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Toggle
            label="Remove course access on a full refund"
            description="Partial refunds never remove access on their own."
            checked={values.revokeEnrollmentOnFullRefund}
            onChange={(checked) =>
              setValues((current) => ({ ...current, revokeEnrollmentOnFullRefund: checked }))
            }
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Features</CardTitle>
          <CardDescription>
            Optional features, off by default. Switching one off hides its screens for students and
            admins; nothing already recorded is deleted.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {FEATURES.map((feature) => (
            <Toggle
              key={feature.key}
              label={feature.label}
              description={feature.description}
              badge={feature.comingSoon ? <Badge>Coming soon</Badge> : undefined}
              checked={values.features[feature.key]}
              onChange={(checked) =>
                setValues((current) => ({
                  ...current,
                  features: { ...current.features, [feature.key]: checked },
                }))
              }
            />
          ))}
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={save.isPending} disabled={!dirty}>
          Save settings
        </Button>
        <Button
          variant="secondary"
          disabled={!dirty || save.isPending}
          onClick={() => {
            setValues(toValues(saved));
            setClientErrors({});
          }}
        >
          Discard changes
        </Button>
      </div>
    </form>
  );
}

/** /admin/settings — device limit, completion threshold, refund default, feature flags. */
export function AdminSettingsPage() {
  usePageTitle('Settings');
  const settings = useQuery({ queryKey: adminSettingsKeys.settings, queryFn: fetchAdminSettings });
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink">Settings</h1>
      {settings.isPending ? (
        <div role="status" className="flex max-w-3xl flex-col gap-4">
          <span className="sr-only">Loading the settings</span>
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : settings.isError ? (
        <ErrorState
          title="We couldn't load the settings"
          message="Check your connection and try again."
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <SettingsForm settings={settings.data} />
      )}
    </div>
  );
}
