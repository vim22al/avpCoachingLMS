import { Plus, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Field, Input, Select, Textarea } from '../../components/ui/Input';
import type { FieldErrors } from '../../lib/form-errors';
import { moveItem, ReorderButtons, useReorderFocus } from '../admin-courses/reorder';

export interface ItemField<T> {
  key: keyof T & string;
  label: string;
  maxLength?: number;
  required?: boolean;
  hint?: string;
  /** A textarea instead of a one-line input. */
  multiline?: boolean;
  /** A select with these options instead of a text input. */
  options?: readonly { value: string; label: string }[];
}

interface ItemListEditorProps<T extends Record<string, string>> {
  /** Error key prefix, e.g. "faqs" → "faqs.2.answer". */
  name: string;
  legend: string;
  hint?: string;
  /** One item, numbered: "Question 3". */
  itemLabel: string;
  items: T[];
  fields: ItemField<T>[];
  /** A new, blank item. */
  blank: T;
  max: number;
  errors: FieldErrors;
  onChange: (items: T[]) => void;
}

/** An editable, reorderable list of small records (benefits, steps, FAQs, links). */
export function ItemListEditor<T extends Record<string, string>>({
  name,
  legend,
  hint,
  itemLabel,
  items,
  fields,
  blank,
  max,
  errors,
  onChange,
}: ItemListEditorProps<T>) {
  const focusAfterMove = useReorderFocus(items);
  const set = (index: number, key: keyof T, value: string) =>
    onChange(items.map((item, i) => (i === index ? { ...item, [key]: value } : item)));

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      {hint && <p className="-mt-1 text-sm text-muted">{hint}</p>}
      {items.length === 0 && <p className="text-sm text-muted">None yet.</p>}
      <ol className="flex flex-col gap-3">
        {items.map((item, index) => {
          const label = `${itemLabel} ${index + 1}`;
          return (
            <li key={index} className="flex flex-col gap-3 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-ink">{label}</span>
                <span className="inline-flex items-center">
                  <ReorderButtons
                    itemKey={`${name}-${index}`}
                    label={label.toLowerCase()}
                    index={index}
                    count={items.length}
                    busy={false}
                    onMove={(delta) => {
                      focusAfterMove(`${name}-${index + delta}`, delta < 0 ? 'up' : 'down');
                      onChange(moveItem(items, index, delta));
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onChange(items.filter((_, i) => i !== index))}
                    aria-label={`Remove ${label.toLowerCase()}`}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {fields.map((field) => (
                  <Field
                    key={field.key}
                    label={`${field.label} ${index + 1}`}
                    required={field.required}
                    hint={field.hint}
                    error={errors[`${name}.${index}.${field.key}`]}
                    className={field.multiline ? 'sm:col-span-2' : undefined}
                  >
                    {(control) =>
                      field.options ? (
                        <Select
                          {...control}
                          value={item[field.key]}
                          onChange={(event) => set(index, field.key, event.target.value)}
                        >
                          {field.options.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </Select>
                      ) : field.multiline ? (
                        <Textarea
                          {...control}
                          rows={3}
                          maxLength={field.maxLength}
                          value={item[field.key]}
                          onChange={(event) => set(index, field.key, event.target.value)}
                        />
                      ) : (
                        <Input
                          {...control}
                          maxLength={field.maxLength}
                          value={item[field.key]}
                          onChange={(event) => set(index, field.key, event.target.value)}
                        />
                      )
                    }
                  </Field>
                ))}
              </div>
            </li>
          );
        })}
      </ol>
      {errors[name] && <p className="text-sm font-medium text-danger">{errors[name]}</p>}
      {items.length < max && (
        <div>
          <Button variant="secondary" size="sm" onClick={() => onChange([...items, { ...blank }])}>
            <Plus aria-hidden="true" className="size-4" />
            Add {itemLabel.toLowerCase()}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
