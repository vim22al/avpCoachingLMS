import type { AdminTestimonial, CreateTestimonialRequest } from '@avp/shared';
import {
  createTestimonialRequestSchema,
  MAX_PAGE_SIZE,
  TESTIMONIAL_QUOTE_MAX_LENGTH,
} from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field, Input, Select, Textarea } from '../../components/ui/Input';
import { siteKeys } from '../site/query-keys';
import { useToast } from '../../hooks/useToast';
import {
  apiFieldErrors,
  formLevelError,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';
import { fetchAdminCourses } from '../admin-courses/api';
import { adminContentKeys, createTestimonial, updateTestimonial } from './api';
import { SiteImageField } from './SiteImageField';

const SHOWN_FIELDS = ['authorName', 'authorTitle', 'quote', 'avatarKey', 'rating', 'courseId'];

interface Values {
  authorName: string;
  authorTitle: string;
  quote: string;
  avatarKey: string | null;
  avatarUrl: string | null;
  rating: string;
  courseId: string;
  isPublished: boolean;
}

function toValues(testimonial: AdminTestimonial | null): Values {
  return {
    authorName: testimonial?.authorName ?? '',
    authorTitle: testimonial?.authorTitle ?? '',
    quote: testimonial?.quote ?? '',
    avatarKey: testimonial?.avatarKey ?? null,
    avatarUrl: testimonial?.avatarUrl ?? null,
    rating: testimonial?.rating ? String(testimonial.rating) : '',
    courseId: testimonial?.course?.id ?? '',
    isPublished: testimonial?.isPublished ?? true,
  };
}

function toRequest(values: Values) {
  return {
    authorName: values.authorName,
    authorTitle: values.authorTitle || null,
    quote: values.quote,
    avatarKey: values.avatarKey,
    rating: values.rating ? Number(values.rating) : null,
    courseId: values.courseId || null,
    isPublished: values.isPublished,
  } satisfies CreateTestimonialRequest;
}

/** Only the fields that differ from the saved testimonial. */
function changes(testimonial: AdminTestimonial, next: ReturnType<typeof toRequest>) {
  const before = toRequest(toValues(testimonial));
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => before[key as keyof typeof before] !== value),
  ) as Partial<ReturnType<typeof toRequest>>;
}

/** Creates a testimonial or edits one (only changed fields are sent). */
export function TestimonialDialog({
  testimonial,
  onClose,
}: {
  testimonial: AdminTestimonial | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [values, setValues] = useState(() => toValues(testimonial));
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const set = <K extends keyof Values>(key: K, value: Values[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const courses = useQuery({
    queryKey: adminContentKeys.courseOptions,
    queryFn: () =>
      fetchAdminCourses({ status: 'PUBLISHED', pageSize: MAX_PAGE_SIZE, sort: 'title' }),
    staleTime: 60_000,
  });
  const courseOptions = new Map(
    (courses.data?.data ?? []).map((course) => [course.id, course.title]),
  );
  if (testimonial?.course) courseOptions.set(testimonial.course.id, testimonial.course.title);

  const save = useMutation({
    mutationFn: (body: ReturnType<typeof toRequest>) =>
      testimonial
        ? updateTestimonial(testimonial.id, changes(testimonial, body))
        : createTestimonial(body),
    onSuccess: async () => {
      toast({ variant: 'success', title: testimonial ? 'Testimonial saved' : 'Testimonial added' });
      onClose();
      await queryClient.invalidateQueries({ queryKey: adminContentKeys.testimonials });
      await queryClient.invalidateQueries({ queryKey: siteKeys.site });
    },
  });

  const errors: FieldErrors = { ...apiFieldErrors(save.error), ...clientErrors };
  const formError = formLevelError(save.error, SHOWN_FIELDS);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = toRequest(values);
    const parsed = createTestimonialRequestSchema.safeParse(body);
    if (!parsed.success) {
      save.reset();
      setClientErrors(zodFieldErrors(parsed.error));
      return;
    }
    setClientErrors({});
    if (testimonial && Object.keys(changes(testimonial, body)).length === 0) {
      onClose();
      return;
    }
    save.mutate(body);
  };

  return (
    <Dialog
      open
      title={testimonial ? `Edit testimonial from ${testimonial.authorName}` : 'New testimonial'}
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" required error={errors.authorName}>
            {(field) => (
              <Input
                {...field}
                maxLength={120}
                value={values.authorName}
                onChange={(event) => set('authorName', event.target.value)}
              />
            )}
          </Field>
          <Field label="Title" hint="E.g. “Student, Pune”. Optional." error={errors.authorTitle}>
            {(field) => (
              <Input
                {...field}
                maxLength={120}
                value={values.authorTitle}
                onChange={(event) => set('authorTitle', event.target.value)}
              />
            )}
          </Field>
        </div>
        <Field label="Quote" required error={errors.quote}>
          {(field) => (
            <Textarea
              {...field}
              rows={4}
              maxLength={TESTIMONIAL_QUOTE_MAX_LENGTH}
              value={values.quote}
              onChange={(event) => set('quote', event.target.value)}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Rating" error={errors.rating}>
            {(field) => (
              <Select
                {...field}
                value={values.rating}
                onChange={(event) => set('rating', event.target.value)}
              >
                <option value="">No rating</option>
                {[5, 4, 3, 2, 1].map((stars) => (
                  <option key={stars} value={stars}>
                    {stars} {stars === 1 ? 'star' : 'stars'}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label="Course"
            hint="Shown on that course's page too. Optional."
            error={errors.courseId}
          >
            {(field) => (
              <Select
                {...field}
                value={values.courseId}
                onChange={(event) => set('courseId', event.target.value)}
              >
                <option value="">No course (home page only)</option>
                {[...courseOptions].map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <SiteImageField
          label="Photo"
          hint="Optional. A square PNG, JPEG or WebP up to 5 MB."
          round
          previewUrl={values.avatarUrl}
          error={errors.avatarKey}
          onChange={(key, url) =>
            setValues((current) => ({ ...current, avatarKey: key, avatarUrl: url }))
          }
        />
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="size-4"
            checked={values.isPublished}
            onChange={(event) => set('isPublished', event.target.checked)}
          />
          Published (shown on the site)
        </label>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {testimonial ? 'Save testimonial' : 'Add testimonial'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
