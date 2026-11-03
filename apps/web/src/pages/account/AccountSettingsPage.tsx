import type { AuthUser, ProfileUser } from '@avp/shared';
import { changePasswordRequestSchema, updateProfileRequestSchema } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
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
import { PasswordInput } from '../../components/ui/PasswordInput';
import { Skeleton } from '../../components/ui/Skeleton';
import { changePassword, fetchProfile, updateProfile } from '../../features/auth/api';
import { PASSWORD_HINT } from '../../features/auth/constants';
import { useAuth } from '../../features/auth/hooks';
import { authKeys } from '../../features/auth/query-keys';
import { useFocusFirstInvalid } from '../../hooks/useFocusFirstInvalid';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import {
  apiFieldErrors,
  errorMessage,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';

/** The session user (GET /auth/me shape) from the profile, without the profile-only fields. */
function toAuthUser(profile: ProfileUser): AuthUser {
  const { id, name, email, role, emailVerified } = profile;
  return { id, name, email, role, emailVerified };
}

function ProfileForm({ profile }: { profile: ProfileUser }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState(profile.name);
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const save = useMutation({
    mutationFn: updateProfile,
    onSuccess: (updated) => {
      queryClient.setQueryData<ProfileUser>(authKeys.profile, updated);
      queryClient.setQueryData<AuthUser | null>(authKeys.me, toAuthUser(updated));
      setPhone(updated.phone ?? '');
      toast({ variant: 'success', title: 'Profile saved' });
    },
    onError: () => focusFirstInvalid(),
  });

  const fieldErrors = { ...apiFieldErrors(save.error), ...clientErrors };
  const formError = formLevelError(save.error, ['name', 'phone']);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The field shows the saved phone, so what is in it is what is kept ('' clears it).
    const parsed = updateProfileRequestSchema.safeParse({ name, phone });
    if (!parsed.success) {
      save.reset();
      setClientErrors(zodFieldErrors(parsed.error));
      focusFirstInvalid();
      return;
    }
    setClientErrors({});
    save.mutate(parsed.data);
  };

  return (
    <form ref={formRef} noValidate onSubmit={onSubmit} className="flex max-w-lg flex-col gap-4">
      {formError && <Alert variant="error">{formError}</Alert>}
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-ink">Email</span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base break-all text-ink">{profile.email}</span>
          {profile.emailVerified ? (
            <Badge variant="success">Verified</Badge>
          ) : (
            <Badge variant="warning">Not verified</Badge>
          )}
        </div>
      </div>
      <Field label="Full name" error={fieldErrors.name} required>
        {(field) => (
          <Input
            {...field}
            name="name"
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label="Phone" hint="Optional. Clear the field to remove it." error={fieldErrors.phone}>
        {(field) => (
          <Input
            {...field}
            type="tel"
            name="phone"
            autoComplete="tel"
            inputMode="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
        )}
      </Field>
      <div>
        <Button type="submit" loading={save.isPending}>
          Save profile
        </Button>
      </div>
    </form>
  );
}

/** Loads GET /me/profile (it has the phone, which /auth/me doesn't) before showing the form. */
function ProfileCard() {
  const profile = useQuery({ queryKey: authKeys.profile, queryFn: fetchProfile });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>Your name appears on receipts and certificates.</CardDescription>
      </CardHeader>
      <CardContent>
        {profile.isError ? (
          <ErrorState
            message="We could not load your profile."
            onRetry={() => void profile.refetch()}
          />
        ) : profile.isPending ? (
          <div
            role="status"
            aria-label="Loading your profile"
            className="flex max-w-lg flex-col gap-4"
          >
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
          </div>
        ) : (
          <ProfileForm profile={profile.data} />
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Announcement emails opt-out (PATCH /me/profile `announcementEmails`), saved as soon as it is
 * switched. Transactional emails (receipts, password resets, expiry reminders) always go out.
 */
function EmailPreferences({ profile }: { profile: ProfileUser }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  // Older APIs leave the field out: everyone receives announcements there.
  const enabled = profile.announcementEmails ?? true;
  const save = useMutation({
    mutationFn: (announcementEmails: boolean) => updateProfile({ announcementEmails }),
    onSuccess: (updated) => {
      queryClient.setQueryData<ProfileUser>(authKeys.profile, updated);
      toast({
        variant: 'success',
        title:
          updated.announcementEmails === false
            ? 'You will no longer get announcement emails'
            : 'Announcement emails switched on',
      });
    },
    onError: (error) =>
      toast({ variant: 'error', title: 'Could not save', description: errorMessage(error) }),
  });
  const checked = save.isPending ? save.variables : enabled;

  return (
    <label className="flex max-w-lg cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        role="switch"
        className="mt-1 size-4 shrink-0 accent-primary"
        checked={checked}
        disabled={save.isPending}
        aria-describedby="announcement-emails-hint"
        onChange={(event) => save.mutate(event.target.checked)}
      />
      <span className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-ink">Announcement emails</span>
        <span id="announcement-emails-hint" className="text-sm text-muted">
          News and updates about your courses from the academy. Receipts, password resets and access
          reminders are always sent.
        </span>
      </span>
    </label>
  );
}

function EmailPreferencesCard() {
  const profile = useQuery({ queryKey: authKeys.profile, queryFn: fetchProfile });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Email preferences</CardTitle>
      </CardHeader>
      <CardContent>
        {profile.isError ? (
          <p className="text-sm text-muted">We could not load your email preferences.</p>
        ) : profile.isPending ? (
          <Skeleton className="h-11 max-w-lg" />
        ) : (
          <EmailPreferences profile={profile.data} />
        )}
      </CardContent>
    </Card>
  );
}

function ChangePasswordForm({ email }: { email: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  const change = useMutation({
    mutationFn: changePassword,
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirm('');
      void queryClient.invalidateQueries({ queryKey: authKeys.sessions });
      void queryClient.invalidateQueries({ queryKey: authKeys.devices });
      toast({
        variant: 'success',
        title: 'Password changed',
        description: 'Your other devices have been signed out.',
      });
    },
    // A wrong current password comes back as VALIDATION_ERROR on `currentPassword`.
    onError: () => focusFirstInvalid(),
  });

  const fieldErrors = { ...apiFieldErrors(change.error), ...clientErrors };
  const formError = formLevelError(change.error, ['currentPassword', 'newPassword']);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = changePasswordRequestSchema.safeParse({ currentPassword, newPassword });
    const errors = parsed.success ? {} : zodFieldErrors(parsed.error);
    if (!errors.newPassword && confirm !== newPassword) {
      errors.confirm = 'The passwords do not match';
    }
    setClientErrors(errors);
    if (!parsed.success || Object.keys(errors).length > 0) {
      change.reset();
      focusFirstInvalid();
      return;
    }
    change.mutate(parsed.data);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Change password</CardTitle>
        <CardDescription>
          Changing your password signs out every other device. This one stays signed in.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form ref={formRef} noValidate onSubmit={onSubmit} className="flex max-w-lg flex-col gap-4">
          {formError && <Alert variant="error">{formError}</Alert>}
          {/* Lets password managers attach the change to the right account. */}
          <input type="hidden" name="username" autoComplete="username" value={email} />
          <Field label="Current password" error={fieldErrors.currentPassword} required>
            {(field) => (
              <PasswordInput
                {...field}
                name="currentPassword"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            )}
          </Field>
          <Field label="New password" hint={PASSWORD_HINT} error={fieldErrors.newPassword} required>
            {(field) => (
              <PasswordInput
                {...field}
                name="newPassword"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
              />
            )}
          </Field>
          <Field label="Confirm new password" error={fieldErrors.confirm} required>
            {(field) => (
              <PasswordInput
                {...field}
                name="confirm"
                autoComplete="new-password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
              />
            )}
          </Field>
          <div>
            <Button type="submit" loading={change.isPending}>
              Change password
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function AccountSettingsPage() {
  usePageTitle('Account settings');
  const { user } = useAuth();
  // The student layout's guard only renders this page for a signed-in user, and its banner
  // covers the unverified-email reminder.
  if (!user) return null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink">Account settings</h1>
      <ProfileCard />
      <EmailPreferencesCard />
      <ChangePasswordForm email={user.email} />
    </div>
  );
}
