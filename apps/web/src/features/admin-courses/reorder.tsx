import { ArrowDown, ArrowUp } from 'lucide-react';
import { useEffect, useRef } from 'react';

/** The list with the item at `index` moved one place up (-1) or down (+1). */
export function moveItem<T>(items: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= items.length) return [...items];
  const next = [...items];
  const [item] = next.splice(index, 1);
  if (item !== undefined) next.splice(target, 0, item);
  return next;
}

/** DOM id of an item's move button, so focus can follow the item after it moves. */
export const reorderButtonId = (key: string, direction: 'up' | 'down') =>
  `reorder-${key}-${direction}`;

interface ReorderButtonsProps {
  /** Stable key for the item (its id, prefixed by kind). */
  itemKey: string;
  /** Accessible name of the item, e.g. `section "Getting started"`. */
  label: string;
  index: number;
  count: number;
  /**
   * Another change is being saved. The buttons stay focusable (aria-disabled, not disabled) so
   * keyboard focus isn't lost while a move is saved; clicks are ignored meanwhile.
   */
  busy: boolean;
  onMove: (delta: -1 | 1) => void;
}

/** Keyboard-friendly reordering: plain buttons, named after the item they move. */
export function ReorderButtons({
  itemKey,
  label,
  index,
  count,
  busy,
  onMove,
}: ReorderButtonsProps) {
  const buttonClasses =
    'inline-flex size-11 items-center justify-center rounded-lg text-muted hover:bg-background hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-wait sm:size-9';
  return (
    <span className="inline-flex">
      <button
        type="button"
        id={reorderButtonId(itemKey, 'up')}
        className={buttonClasses}
        disabled={index === 0}
        aria-disabled={busy || undefined}
        onClick={() => {
          if (!busy) onMove(-1);
        }}
        aria-label={`Move ${label} up`}
      >
        <ArrowUp aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        id={reorderButtonId(itemKey, 'down')}
        className={buttonClasses}
        disabled={index === count - 1}
        aria-disabled={busy || undefined}
        onClick={() => {
          if (!busy) onMove(1);
        }}
        aria-label={`Move ${label} down`}
      >
        <ArrowDown aria-hidden="true" className="size-4" />
      </button>
    </span>
  );
}

/**
 * After a move, puts focus back on the moved item's button (or its other button when it reached
 * the end of the list), so keyboard users can keep pressing to move it further.
 */
export function useReorderFocus(trigger: unknown) {
  const pending = useRef<{ key: string; direction: 'up' | 'down' } | null>(null);
  useEffect(() => {
    const target = pending.current;
    if (!target) return;
    const other = target.direction === 'up' ? 'down' : 'up';
    const button = [target.direction, other]
      .map((direction) =>
        document.getElementById(reorderButtonId(target.key, direction as 'up' | 'down')),
      )
      .find(
        (element): element is HTMLButtonElement =>
          element instanceof HTMLButtonElement && !element.disabled,
      );
    if (button) {
      button.focus();
      pending.current = null;
    }
  }, [trigger]);
  return (key: string, direction: 'up' | 'down') => {
    pending.current = { key, direction };
  };
}
