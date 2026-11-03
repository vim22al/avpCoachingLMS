import { useEffect, useRef } from 'react';

/**
 * Focuses the element when it first renders. For headings or messages that replace a form
 * (e.g. "Check your email"), so focus doesn't fall back to the page body; give the element
 * tabIndex={-1}.
 */
export function useFocusOnMount<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (enabled) ref.current?.focus();
  }, [enabled]);
  return ref;
}
