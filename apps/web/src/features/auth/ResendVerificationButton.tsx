import { Button } from '../../components/ui/Button';
import { useToast } from '../../hooks/useToast';
import { errorMessage } from '../../lib/form-errors';
import { useResendVerification } from './hooks';

interface ResendVerificationButtonProps {
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/** Emails a fresh verification link to the signed-in user (POST /auth/resend-verification). */
export function ResendVerificationButton({
  variant = 'secondary',
  size = 'md',
  className,
}: ResendVerificationButtonProps) {
  const resend = useResendVerification();
  const { toast } = useToast();

  const onClick = () => {
    resend.mutate(undefined, {
      onSuccess: () =>
        toast({
          variant: 'success',
          title: 'Verification email sent',
          description: 'Check your inbox (and spam folder) for the new link.',
        }),
      onError: (error) =>
        toast({
          variant: 'error',
          title: 'Could not send the email',
          description: errorMessage(error),
        }),
    });
  };

  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      loading={resend.isPending}
      disabled={resend.isSuccess}
      onClick={onClick}
    >
      {resend.isSuccess ? 'Email sent' : 'Resend verification email'}
    </Button>
  );
}
