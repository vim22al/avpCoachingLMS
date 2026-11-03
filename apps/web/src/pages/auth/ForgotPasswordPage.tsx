import { Link } from 'react-router';
import { forgotPassword } from '../../features/auth/api';
import { AuthCard, TEXT_LINK_CLASSES } from '../../features/auth/AuthCard';
import { EmailLinkRequestForm } from '../../features/auth/EmailLinkRequestForm';
import { usePageTitle } from '../../hooks/usePageTitle';

export function ForgotPasswordPage() {
  usePageTitle('Forgot password');
  return (
    <AuthCard
      title="Forgot your password?"
      description="Enter your account email and we'll send you a link to choose a new password."
      footer={
        <p>
          Remembered it?{' '}
          <Link to="/login" className={TEXT_LINK_CLASSES}>
            Back to log in
          </Link>
        </p>
      }
    >
      <EmailLinkRequestForm
        request={forgotPassword}
        submitLabel="Send reset link"
        sentMessage={(email) => (
          <p>
            If an account exists for <strong className="break-all">{email}</strong>, a reset link is
            on its way. It works for 30 minutes. Check your spam folder if it doesn't arrive.
          </p>
        )}
      />
    </AuthCard>
  );
}
