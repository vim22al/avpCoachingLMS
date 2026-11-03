import type { AccessPolicy, AdminCourseDetail, CourseVisibility } from '@avp/shared';
import {
  ACCESS_POLICIES,
  COURSE_SHORT_DESCRIPTION_MAX_LENGTH,
  COURSE_SUBTITLE_MAX_LENGTH,
  COURSE_TITLE_MAX_LENGTH,
  COURSE_VISIBILITIES,
  SEO_DESCRIPTION_MAX_LENGTH,
  SEO_TITLE_MAX_LENGTH,
  updateCourseRequestSchema,
} from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Field, Input, Select, Textarea } from '../../components/ui/Input';
import { useFocusFirstInvalid } from '../../hooks/useFocusFirstInvalid';
import { useToast } from '../../hooks/useToast';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard';
import { isApiError } from '../../lib/api-client';
import {
  apiFieldErrors,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';
import { updateCourse } from './api';
import {
  changedValues,
  COURSE_FORM_FIELDS,
  toCourseValues,
  toFormRowErrors,
  toFormState,
  type CourseFormState,
  type ListIndexMaps,
} from './course-form';
import { storeCourse, useAdminCategories } from './hooks';
import { ACCESS_POLICY_LABELS, IssueList, VISIBILITY_HINTS, VISIBILITY_LABELS } from './labels';
import { CategoryPicker, FaqEditor, TextListEditor } from './ListEditors';
import { RichTextEditor } from './RichTextEditor';

/** Fields inside the form's list editors report errors as "faqs.0.question" etc. */
const SHOWN_FIELDS = (errors: FieldErrors) => [
  ...COURSE_FORM_FIELDS,
  ...Object.keys(errors).filter((path) =>
    /^(learningOutcomes|requirements|targetAudience|faqs)\.\d+/.test(path),
  ),
];

function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">{children}</CardContent>
    </Card>
  );
}

const counter = (value: string, max: number) => `${value.length}/${max} characters`;

/**
 * Every editable course field (docs/PRD.md §4.4). Saving sends only what changed. The form keeps
 * its own copy of the values, so publishing or uploading a thumbnail never discards edits.
 */
export function CourseDetailsForm({ course }: { course: AdminCourseDetail }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const categories = useAdminCategories();
  const [state, setState] = useState<CourseFormState>(() => toFormState(course));
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  // Which form row each list item of the last save came from, for placing server errors.
  const [sentRows, setSentRows] = useState<ListIndexMaps | null>(null);
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();

  // Unsaved edits are protected when leaving (tabs, links, closing the browser tab).
  const current = toCourseValues(state);
  const dirty =
    Object.keys(current.errors).length > 0 ||
    Object.keys(changedValues(current.values, course)).length > 0;
  const leaveGuard = useUnsavedChangesGuard(dirty);

  const save = useMutation({
    mutationFn: (input: Parameters<typeof updateCourse>[1]) => updateCourse(course.id, input),
    onSuccess: (updated) => {
      storeCourse(queryClient, updated);
      setState(toFormState(updated));
      toast({ variant: 'success', title: 'Course saved' });
    },
    onError: () => focusFirstInvalid(),
  });

  const set = <K extends keyof CourseFormState>(key: K, value: CourseFormState[K]) =>
    setState((current) => ({ ...current, [key]: value }));

  const apiErrors = apiFieldErrors(save.error);
  const serverErrors = sentRows ? toFormRowErrors(apiErrors, sentRows) : apiErrors;
  // A taken slug comes back as 409 CONFLICT; show it on the slug field.
  if (isApiError(save.error, 'CONFLICT')) serverErrors.slug = save.error.message;
  const errors: FieldErrors = { ...serverErrors, ...clientErrors };
  const publishBlocked = isApiError(save.error, 'PUBLISH_REQUIREMENTS_NOT_MET') ? save.error : null;
  const formError =
    publishBlocked || isApiError(save.error, 'CONFLICT')
      ? null
      : formLevelError(save.error, SHOWN_FIELDS(errors));

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { values, errors: conversionErrors, indexMaps } = toCourseValues(state);
    const changes = changedValues(values, course);
    const parsed = updateCourseRequestSchema.safeParse(changes);
    // List errors index the sent list (blank rows dropped): show them under the form's rows.
    const parseErrors = parsed.success
      ? {}
      : toFormRowErrors(zodFieldErrors(parsed.error), indexMaps);
    delete parseErrors.form; // "Nothing to update" is handled below.
    const allErrors = { ...parseErrors, ...conversionErrors };
    if (Object.keys(allErrors).length > 0) {
      save.reset();
      setClientErrors(allErrors);
      focusFirstInvalid();
      return;
    }
    setClientErrors({});
    if (Object.keys(changes).length === 0) {
      toast({ variant: 'info', title: 'No changes to save' });
      return;
    }
    setSentRows(indexMaps);
    save.mutate(changes);
  };

  return (
    <form ref={formRef} noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
      {leaveGuard}
      {formError && <Alert variant="error">{formError}</Alert>}
      {publishBlocked && (
        <Alert variant="error" title="This change would break a published course">
          <IssueList issues={publishBlocked.details} />
          <p className="mt-2">Fix these, or unpublish the course first.</p>
        </Alert>
      )}

      <FormSection title="Basics">
        <Field
          label="Title"
          required
          error={errors.title}
          hint={counter(state.title, COURSE_TITLE_MAX_LENGTH)}
        >
          {(field) => (
            <Input
              {...field}
              value={state.title}
              maxLength={COURSE_TITLE_MAX_LENGTH}
              onChange={(event) => set('title', event.target.value)}
            />
          )}
        </Field>
        <Field
          label="URL slug"
          required
          error={errors.slug}
          hint={`The course address: /courses/${state.slug || '…'}. Lowercase letters, numbers and hyphens.`}
        >
          {(field) => (
            <Input
              {...field}
              value={state.slug}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => set('slug', event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Subtitle"
          error={errors.subtitle}
          hint={counter(state.subtitle, COURSE_SUBTITLE_MAX_LENGTH)}
        >
          {(field) => (
            <Input
              {...field}
              value={state.subtitle}
              maxLength={COURSE_SUBTITLE_MAX_LENGTH}
              onChange={(event) => set('subtitle', event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Short description"
          error={errors.shortDescription}
          hint={`Shown on course cards and in search results. ${counter(state.shortDescription, COURSE_SHORT_DESCRIPTION_MAX_LENGTH)}`}
        >
          {(field) => (
            <Textarea
              {...field}
              rows={3}
              value={state.shortDescription}
              maxLength={COURSE_SHORT_DESCRIPTION_MAX_LENGTH}
              onChange={(event) => set('shortDescription', event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Full description"
          error={errors.descriptionHtml}
          hint="Basic formatting only (paragraphs, headings, bold, italic, lists, https links). Anything else is removed when you save."
        >
          {(field) => (
            <RichTextEditor
              {...field}
              value={state.descriptionHtml}
              savedHtml={course.descriptionHtml}
              onChange={(value) => set('descriptionHtml', value)}
            />
          )}
        </Field>
        <CategoryPicker
          categories={categories.data}
          selected={state.categoryIds}
          onChange={(ids) => set('categoryIds', ids)}
          error={errors.categoryIds}
        />
      </FormSection>

      <FormSection title="Pricing & access">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label="Price (₹)"
            required
            error={errors.pricePaise}
            hint="In rupees, e.g. 4999 or 499.50. Enter 0 for a free course."
          >
            {(field) => (
              <Input
                {...field}
                inputMode="decimal"
                value={state.price}
                onChange={(event) => set('price', event.target.value)}
              />
            )}
          </Field>
          <Field
            label="Sale price (₹)"
            error={errors.salePricePaise}
            hint="Optional. Must be lower than the price. Leave empty for no sale."
          >
            {(field) => (
              <Input
                {...field}
                inputMode="decimal"
                value={state.salePrice}
                onChange={(event) => set('salePrice', event.target.value)}
              />
            )}
          </Field>
        </div>
        <Field label="Access" error={errors.accessPolicy}>
          {(field) => (
            <Select
              {...field}
              value={state.accessPolicy}
              onChange={(event) => set('accessPolicy', event.target.value as AccessPolicy)}
            >
              {ACCESS_POLICIES.map((policy) => (
                <option key={policy} value={policy}>
                  {ACCESS_POLICY_LABELS[policy]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {state.accessPolicy === 'DAYS_AFTER_ENROLLMENT' && (
          <Field label="Days of access" required error={errors.accessDays}>
            {(field) => (
              <Input
                {...field}
                type="number"
                inputMode="numeric"
                min={1}
                value={state.accessDays}
                onChange={(event) => set('accessDays', event.target.value)}
              />
            )}
          </Field>
        )}
        {state.accessPolicy === 'FIXED_DATE' && (
          <Field
            label="Access ends"
            required
            error={errors.accessEndsAt}
            hint="Your local time. Must be in the future when you publish."
          >
            {(field) => (
              <Input
                {...field}
                type="datetime-local"
                value={state.accessEndsAt}
                onChange={(event) => set('accessEndsAt', event.target.value)}
              />
            )}
          </Field>
        )}
        <label className="flex min-h-11 items-start gap-3 text-sm text-ink">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={state.allowRepurchase}
            onChange={(event) => set('allowRepurchase', event.target.checked)}
          />
          <span>
            <span className="font-medium">Allow buying again after access ends</span>
            <span className="block text-muted">
              Lets students renew once their access period is over.
            </span>
          </span>
        </label>
        <Field
          label="Visibility"
          error={errors.visibility}
          hint={VISIBILITY_HINTS[state.visibility]}
        >
          {(field) => (
            <Select
              {...field}
              value={state.visibility}
              onChange={(event) => set('visibility', event.target.value as CourseVisibility)}
            >
              {COURSE_VISIBILITIES.map((visibility) => (
                <option key={visibility} value={visibility}>
                  {VISIBILITY_LABELS[visibility]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </FormSection>

      <FormSection title="Course page">
        <TextListEditor
          name="learningOutcomes"
          legend="What students will learn"
          itemLabel="Outcome"
          items={state.learningOutcomes}
          onChange={(items) => set('learningOutcomes', items)}
          errors={errors}
        />
        <TextListEditor
          name="targetAudience"
          legend="Who this course is for"
          itemLabel="Audience"
          items={state.targetAudience}
          onChange={(items) => set('targetAudience', items)}
          errors={errors}
        />
        <TextListEditor
          name="requirements"
          legend="Requirements"
          itemLabel="Requirement"
          items={state.requirements}
          onChange={(items) => set('requirements', items)}
          errors={errors}
        />
        <FaqEditor faqs={state.faqs} onChange={(faqs) => set('faqs', faqs)} errors={errors} />
      </FormSection>

      <FormSection title="Search engines">
        <Field
          label="SEO title"
          error={errors.seoTitle}
          hint={`Optional; the course title is used otherwise. ${counter(state.seoTitle, SEO_TITLE_MAX_LENGTH)}`}
        >
          {(field) => (
            <Input
              {...field}
              value={state.seoTitle}
              maxLength={SEO_TITLE_MAX_LENGTH}
              onChange={(event) => set('seoTitle', event.target.value)}
            />
          )}
        </Field>
        <Field
          label="SEO description"
          error={errors.seoDescription}
          hint={`Optional; the short description is used otherwise. ${counter(state.seoDescription, SEO_DESCRIPTION_MAX_LENGTH)}`}
        >
          {(field) => (
            <Textarea
              {...field}
              rows={2}
              value={state.seoDescription}
              maxLength={SEO_DESCRIPTION_MAX_LENGTH}
              onChange={(event) => set('seoDescription', event.target.value)}
            />
          )}
        </Field>
      </FormSection>

      <div className="sticky bottom-0 -mx-4 flex justify-end border-t border-border bg-surface/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
        <Button type="submit" loading={save.isPending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}
