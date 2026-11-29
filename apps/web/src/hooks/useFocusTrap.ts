import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// The open traps, innermost last. Only that one handles keys, so Escape in a dialog opened over
// another one (or over the mobile navigation drawer) closes just that dialog.
const openTraps = new Set<object>();

interface FocusTrapOptions {
  onEscape: () => void;
  /** Selector of the element to focus first; defaults to the first focusable one. */
  initialFocus?: string;
  /** Where focus goes when the trap ends; defaults to whatever had it before. */
  returnFocus?: RefObject<HTMLElement | null>;
}

/**
 * Focus handling for something modal (dialogs, the mobile navigation drawer): while `active`,
 * focus moves into the container, Tab and Shift+Tab wrap around inside it, and Escape calls
 * `onEscape`. When it ends, focus goes back to where it came from.
 */
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  { onEscape, initialFocus, returnFocus }: FocusTrapOptions,
): void {
  // Read inside the effect without re-running it when the parent re-renders.
  const onEscapeRef = useRef(onEscape);
  useEffect(() => {
    onEscapeRef.current = onEscape;
  });

  useEffect(() => {
    if (!active) return;
    const trap = {};
    openTraps.add(trap);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const back = returnFocus?.current ?? opener;
    const container = containerRef.current;
    const target =
      (initialFocus ? container?.querySelector<HTMLElement>(initialFocus) : null) ??
      container?.querySelector<HTMLElement>(FOCUSABLE) ??
      container;
    target?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if ([...openTraps].at(-1) !== trap) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        onEscapeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !container) return;
      const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      // From outside (or from the container itself), Tab comes back in at either end.
      const current = document.activeElement;
      const inside = current !== container && container.contains(current);
      if (event.shiftKey && (!inside || current === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || current === last)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      openTraps.delete(trap);
      if (back?.isConnected) back.focus();
    };
  }, [active, initialFocus, containerRef, returnFocus]);
}
