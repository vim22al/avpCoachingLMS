import { HONEYPOT_FIELD } from '@avp/shared';
import { useId } from 'react';

/**
 * The spam trap of the public forms (`website`, docs/API.md §4): moved off-screen, hidden from
 * screen readers and skipped by Tab and autofill, so only bots fill it in. The server answers
 * them with the usual success and stores nothing.
 */
export function Honeypot({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div aria-hidden="true" className="absolute -left-[10000px] top-auto h-px w-px overflow-hidden">
      <label htmlFor={id}>Leave this field empty</label>
      <input
        id={id}
        type="text"
        name={HONEYPOT_FIELD}
        tabIndex={-1}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
