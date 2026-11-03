import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * After a failed submit, moves focus to the form's first invalid control, so keyboard and
 * screen-reader users land on the problem and hear its error (linked by aria-describedby)
 * instead of a submit that seems to do nothing. Call `focusFirstInvalid()` in the same tick
 * that sets the errors; the focus happens once they have rendered.
 */
export function useFocusFirstInvalid() {
  const formRef = useRef<HTMLFormElement>(null);
  const [requests, setRequests] = useState(0);

  useEffect(() => {
    if (requests === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [requests]);

  const focusFirstInvalid = useCallback(() => setRequests((count) => count + 1), []);
  return { formRef, focusFirstInvalid };
}
