import { useNavigate } from 'react-router';
import { useToast } from '../../hooks/useToast';
import { errorMessage } from '../../lib/form-errors';
import { useLogout } from './hooks';

/** Logs out, then goes to the home page with a confirmation toast. */
export function useLogoutAction() {
  const navigate = useNavigate();
  const { toast } = useToast();
  // Done in beforeSignOut rather than a mutate() callback: leaving a dashboard page unmounts the
  // component that started the logout, and mutate() callbacks don't run after unmount.
  const logout = useLogout({
    beforeSignOut: async () => {
      // flushSync commits the home page before the user is cleared. Router updates are
      // otherwise transitions, so the protected page's guard would render first and bounce to
      // /login?next=… instead.
      await navigate('/', { flushSync: true });
      toast({ variant: 'success', title: 'You have logged out' });
    },
  });

  const run = () => {
    logout.mutate(undefined, {
      onError: (error) =>
        toast({ variant: 'error', title: 'Could not log out', description: errorMessage(error) }),
    });
  };

  return { logout: run, isPending: logout.isPending };
}
