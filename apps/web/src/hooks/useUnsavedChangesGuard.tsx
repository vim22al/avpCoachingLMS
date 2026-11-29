import { useEffect, useRef, useState } from 'react';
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

interface MountedGuard {
  /** Resolves true at once when nothing is at stake; otherwise asks in the guard's dialog. */
  confirmLeave: () => Promise<boolean>;
  /** While on, navigation passes without asking. */
  setLeaving: (leaving: boolean) => void;
}

// Every guard on screen, for leaveAfterConfirming().
const mountedGuards = new Set<MountedGuard>();

/**
 * Runs `leave` (a way off the page that the router can't hold back in time, such as logging out:
 * the session is gone before the page changes) only if the user agrees to lose what the guards
 * protect. Each guard with something at stake asks first, in its usual dialog; while `leave`
 * runs, the guards let navigation through so the way out isn't held a second time. Resolves
 * false, without running `leave`, when the user chose to stay.
 */
export async function leaveAfterConfirming(leave: () => Promise<unknown>): Promise<boolean> {
  const guards = [...mountedGuards];
  for (const guard of guards) {
    if (!(await guard.confirmLeave())) return false;
  }
  for (const guard of guards) guard.setLeaving(true);
  try {
    await leave();
  } finally {
    for (const guard of guards) guard.setLeaving(false);
  }
  return true;
}

/**
 * Warns before unsaved form edits are thrown away: in-app navigation (links, tabs, back button)
 * asks for confirmation in a dialog, and closing or reloading the tab triggers the browser's
 * own "Leave site?" prompt. Logging out asks the same question first (leaveAfterConfirming).
 * Render the returned element next to the form. `messages` replaces the dialog's wording when
 * something other than a form is at stake (e.g. an upload in progress).
 */
export function useUnsavedChangesGuard(dirty: boolean, messages: GuardMessages = UNSAVED_FORM) {
  const dirtyRef = useRef(dirty);
  const leaving = useRef(false);
  // The answer leaveAfterConfirming() waits for while the dialog asks on its behalf.
  const answerRef = useRef<((leave: boolean) => void) | null>(null);
  const [asking, setAsking] = useState(false);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      !leaving.current &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );

  useEffect(() => {
    dirtyRef.current = dirty;
  });

  useEffect(() => {
    const guard: MountedGuard = {
      confirmLeave: () => {
        if (!dirtyRef.current) return Promise.resolve(true);
        answerRef.current?.(false);
        return new Promise((resolve) => {
          answerRef.current = resolve;
          setAsking(true);
        });
      },
      setLeaving: (value) => {
        leaving.current = value;
      },
    };
    mountedGuards.add(guard);
    return () => {
      mountedGuards.delete(guard);
      // Gone while asking: nothing is left to protect.
      answerRef.current?.(true);
      answerRef.current = null;
    };
  }, []);

  const answer = (leave: boolean) => {
    const resolve = answerRef.current;
    answerRef.current = null;
    setAsking(false);
    resolve?.(leave);
  };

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
      open={asking || blocker.state === 'blocked'}
      title={messages.title}
      description={messages.description}
      confirmLabel={messages.confirmLabel}
      destructive
      onConfirm={() => (asking ? answer(true) : blocker.proceed?.())}
      onClose={() => (asking ? answer(false) : blocker.reset?.())}
    />
  );
}
