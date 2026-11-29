import { MailWarning } from 'lucide-react';
import { useAuth, useRecheckWhileUnverified } from './hooks';
import { ResendVerificationButton } from './ResendVerificationButton';

/**
 * Reminds a signed-in user to verify their email; buying needs it (owner decision D7). It goes
 * away when the user comes back from the emailed link, which opens in another tab.
 */
export function UnverifiedEmailBanner() {
  const { user } = useAuth();
  useRecheckWhileUnverified();
  if (!user || user.emailVerified) return null;

  return (
    <section
      aria-labelledby="verify-email-banner"
      className="mb-6 flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning-light p-4 sm:flex-row sm:items-center"
    >
      <MailWarning aria-hidden="true" className="size-6 shrink-0 text-warning" />
      <div className="min-w-0 flex-1 text-sm">
        <h2 id="verify-email-banner" className="font-semibold text-ink">
          Please verify your email
        </h2>
        <p className="mt-0.5 text-ink">
          We sent a link to <strong className="break-all">{user.email}</strong>. You need a verified
          email to buy courses.
        </p>
      </div>
      <ResendVerificationButton className="shrink-0 self-start sm:self-center" />
    </section>
  );
}
