import { useState, type ReactNode, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import type { OverviewRange } from './api';
import { customRangeError, RANGE_PRESETS, type RangePreset } from './range';

/** The URL params of a range choice: `{}` (the 30-day default), `{ range }` or a custom range. */
export type RangeParams = { range?: string; from?: string; to?: string };

/** Replaces the range params in `current` (keeping every other param) and drops `page`. */
export function withRangeParams(current: URLSearchParams, next: RangeParams): URLSearchParams {
  const params = new URLSearchParams(current);
  for (const key of ['range', 'from', 'to', 'page']) params.delete(key);
  for (const [key, value] of Object.entries(next)) {
    if (value) params.set(key, value);
  }
  return params;
}

function CustomRangeForm({
  initial,
  onApply,
}: {
  initial: OverviewRange;
  onApply: (range: OverviewRange) => void;
}) {
  const [range, setRange] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = customRangeError(range);
    setError(problem);
    if (!problem) onApply(range);
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Field label="From" className="sm:w-44">
          {(field) => (
            <Input
              {...field}
              type="date"
              value={range.from}
              max={range.to || undefined}
              onChange={(event) =>
                setRange((current) => ({ ...current, from: event.target.value }))
              }
            />
          )}
        </Field>
        <Field label="To" className="sm:w-44">
          {(field) => (
            <Input
              {...field}
              type="date"
              value={range.to}
              min={range.from || undefined}
              onChange={(event) => setRange((current) => ({ ...current, to: event.target.value }))}
            />
          )}
        </Field>
        <Button type="submit" variant="secondary">
          Apply
        </Button>
      </div>
      {error && <Alert variant="error">{error}</Alert>}
    </form>
  );
}

/**
 * Date range presets (IST days) plus a custom from/to form, shared by the overview and the
 * reports. The choice lives in the URL: the parent applies `onChange`'s params.
 */
export function RangePicker({
  preset,
  range,
  onChange,
  children,
}: {
  preset: RangePreset;
  range: OverviewRange;
  onChange: (next: RangeParams) => void;
  /** Extra controls under the presets (e.g. the reports' grouping). */
  children?: ReactNode;
}) {
  const [customOpen, setCustomOpen] = useState(preset === 'custom');

  const choosePreset = (value: Exclude<RangePreset, 'custom'>) => {
    setCustomOpen(false);
    onChange(value === '30d' ? {} : { range: value });
  };

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4">
      <div role="group" aria-label="Date range" className="flex flex-wrap gap-2">
        {RANGE_PRESETS.map((item) => (
          <Button
            key={item.value}
            size="sm"
            variant={preset === item.value && !customOpen ? 'primary' : 'secondary'}
            aria-pressed={preset === item.value && !customOpen}
            onClick={() => choosePreset(item.value)}
          >
            {item.label}
          </Button>
        ))}
        <Button
          size="sm"
          variant={customOpen || preset === 'custom' ? 'primary' : 'secondary'}
          aria-pressed={customOpen || preset === 'custom'}
          onClick={() => setCustomOpen(true)}
        >
          Custom
        </Button>
      </div>
      {customOpen && (
        <CustomRangeForm
          initial={range}
          onApply={(next) => onChange({ range: 'custom', ...next })}
        />
      )}
      {children}
    </div>
  );
}
