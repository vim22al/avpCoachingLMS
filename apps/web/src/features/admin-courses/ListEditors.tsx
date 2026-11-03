import type { AdminCategory, CourseFaq } from '@avp/shared';
import {
  COURSE_FAQ_ANSWER_MAX_LENGTH,
  COURSE_FAQ_MAX_ITEMS,
  COURSE_FAQ_QUESTION_MAX_LENGTH,
  COURSE_LIST_ITEM_MAX_LENGTH,
  COURSE_LIST_MAX_ITEMS,
} from '@avp/shared';
import { Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';
import { Field, Input, Textarea } from '../../components/ui/Input';
import type { FieldErrors } from '../../lib/form-errors';

interface FieldsetProps {
  legend: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}

function Fieldset({ legend, hint, error, children }: FieldsetProps) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-medium text-ink">{legend}</legend>
      {hint && <p className="-mt-1 text-sm text-muted">{hint}</p>}
      {children}
      {error && <p className="text-sm font-medium text-danger">{error}</p>}
    </fieldset>
  );
}

interface TextListEditorProps {
  /** The API field, e.g. "learningOutcomes"; item errors arrive as "learningOutcomes.2". */
  name: string;
  legend: string;
  /** Label of one item, numbered: "Outcome 1". */
  itemLabel: string;
  hint?: string;
  items: string[];
  onChange: (items: string[]) => void;
  errors: FieldErrors;
}

/** An editable list of short lines (outcomes, requirements, audience). */
export function TextListEditor({
  name,
  legend,
  itemLabel,
  hint,
  items,
  onChange,
  errors,
}: TextListEditorProps) {
  const set = (index: number, value: string) =>
    onChange(items.map((item, i) => (i === index ? value : item)));
  const remove = (index: number) => onChange(items.filter((_, i) => i !== index));

  return (
    <Fieldset legend={legend} hint={hint} error={errors[name]}>
      {items.map((item, index) => (
        <div key={index} className="flex items-start gap-2">
          <Field
            label={`${itemLabel} ${index + 1}`}
            error={errors[`${name}.${index}`]}
            className="flex-1"
          >
            {(field) => (
              <Input
                {...field}
                value={item}
                maxLength={COURSE_LIST_ITEM_MAX_LENGTH}
                onChange={(event) => set(index, event.target.value)}
              />
            )}
          </Field>
          <Button
            variant="ghost"
            className="mt-7 shrink-0"
            onClick={() => remove(index)}
            aria-label={`Remove ${itemLabel.toLowerCase()} ${index + 1}`}
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </Button>
        </div>
      ))}
      {items.length < COURSE_LIST_MAX_ITEMS && (
        <div>
          <Button variant="secondary" size="sm" onClick={() => onChange([...items, ''])}>
            <Plus aria-hidden="true" className="size-4" />
            Add {itemLabel.toLowerCase()}
          </Button>
        </div>
      )}
    </Fieldset>
  );
}

interface FaqEditorProps {
  faqs: CourseFaq[];
  onChange: (faqs: CourseFaq[]) => void;
  errors: FieldErrors;
}

export function FaqEditor({ faqs, onChange, errors }: FaqEditorProps) {
  const set = (index: number, changes: Partial<CourseFaq>) =>
    onChange(faqs.map((faq, i) => (i === index ? { ...faq, ...changes } : faq)));

  return (
    <Fieldset
      legend="FAQs"
      hint="Questions buyers often ask about this course."
      error={errors.faqs}
    >
      {faqs.map((faq, index) => (
        <div key={index} className="flex flex-col gap-3 rounded-lg border border-border p-3">
          <Field label={`Question ${index + 1}`} error={errors[`faqs.${index}.question`]}>
            {(field) => (
              <Input
                {...field}
                value={faq.question}
                maxLength={COURSE_FAQ_QUESTION_MAX_LENGTH}
                onChange={(event) => set(index, { question: event.target.value })}
              />
            )}
          </Field>
          <Field label={`Answer ${index + 1}`} error={errors[`faqs.${index}.answer`]}>
            {(field) => (
              <Textarea
                {...field}
                rows={3}
                value={faq.answer}
                maxLength={COURSE_FAQ_ANSWER_MAX_LENGTH}
                onChange={(event) => set(index, { answer: event.target.value })}
              />
            )}
          </Field>
          <div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onChange(faqs.filter((_, i) => i !== index))}
            >
              <Trash2 aria-hidden="true" className="size-4" />
              Remove question {index + 1}
            </Button>
          </div>
        </div>
      ))}
      {faqs.length < COURSE_FAQ_MAX_ITEMS && (
        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onChange([...faqs, { question: '', answer: '' }])}
          >
            <Plus aria-hidden="true" className="size-4" />
            Add question
          </Button>
        </div>
      )}
    </Fieldset>
  );
}

interface CategoryPickerProps {
  categories: AdminCategory[] | undefined;
  selected: string[];
  onChange: (ids: string[]) => void;
  error?: string;
}

/** Checkboxes rather than a multi-select: easier with a keyboard, a screen reader or a thumb. */
export function CategoryPicker({ categories, selected, onChange, error }: CategoryPickerProps) {
  const toggle = (id: string, checked: boolean) =>
    onChange(checked ? [...selected, id] : selected.filter((value) => value !== id));

  return (
    <Fieldset legend="Categories" error={error}>
      {categories === undefined ? (
        <p className="text-sm text-muted">Loading categories…</p>
      ) : categories.length === 0 ? (
        <p className="text-sm text-muted">
          No categories yet.{' '}
          <Link to="/admin/categories" className="font-semibold text-primary hover:underline">
            Create one
          </Link>
          .
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {categories.map((category) => (
            <label
              key={category.id}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm text-ink has-checked:border-primary has-checked:bg-primary-light"
            >
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={selected.includes(category.id)}
                onChange={(event) => toggle(category.id, event.target.checked)}
              />
              {category.name}
            </label>
          ))}
        </div>
      )}
    </Fieldset>
  );
}
