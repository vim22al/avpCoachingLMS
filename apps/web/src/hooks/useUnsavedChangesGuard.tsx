import { useEffect } from 'react';
import { useBlocker } from 'react-router';
import { ConfirmDialog } from '../components/ui/Dialog';

export interface GuardMessages {
  title: string;
  description: string;
  confirmLabel: string;
}

const UNSAVED_FORM: GuardMessages = {
  title: 'Leave without saving?',
  description: 'You have unsaved changes on this page. If you leave now, they will be lost.',
  confirmLabel: 'Leave without saving',
};

/**
 * Warns before unsaved form edits are thrown away: in-app navigation (links, tabs, back button)
 * asks for confirmation in a dialog, and closing or reloading the tab triggers the browser's
 * own "Leave site?" prompt. Render the returned element next to the form. `messages` replaces the
 * dialog's wording when something other than a form is at stake (e.g. an upload in progress).
 */
export function useUnsavedChangesGuard(dirty: boolean, messages: GuardMessages = UNSAVED_FORM) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Edits saved (or undone) while the dialog was open: nothing to protect any more.
  useEffect(() => {
    if (blocker.state === 'blocked' && !dirty) blocker.proceed();
  }, [blocker, dirty]);

  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      title={messages.title}
      description={messages.description}
      confirmLabel={messages.confirmLabel}
      destructive
      onConfirm={() => blocker.proceed?.()}
      onClose={() => blocker.reset?.()}
    />
  );
}
