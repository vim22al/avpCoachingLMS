import type { AdminCoupon, CreateCoupon, CouponType } from '@avp/shared';
import { COUPON_CODE_MAX_LENGTH, MAX_PAGE_SIZE } from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field, Input, Select } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import { apiFieldErrors, formLevelError, type FieldErrors } from '../../lib/form-errors';
import { fetchAdminCourses } from '../admin-courses/api';
import { createCoupon, updateCoupon } from './api';
import {
  couponChanges,
  couponToForm,
  EMPTY_COUPON,
  parseCouponForm,
  usageCount,
  type CouponFormValues,
} from './coupon-form';
import { adminCouponKeys } from './query-keys';

const SHOWN_FIELDS = [
  'code',
  'type',
  'percentOff',
  'amountOffPaise',
  'maxDiscountPaise',
  'minOrderPaise',
  'startsAt',
  'expiresAt',
  'maxRedemptions',
  'perUserLimit',
  'courseIds',
];

function CoursePicker({
  selected,
  error,
  extra,
  onChange,
}: {
  selected: string[];
  error?: string;
  /** Courses already on the coupon (shown even if the list below doesn't include them). */
  extra: { id: string; title: string }[];
  onChange: (ids: string[]) => void;
}) {
  const courses = useQuery({
    queryKey: adminCouponKeys.courseOptions,
    queryFn: () => fetchAdminCourses({ pageSize: MAX_PAGE_SIZE }),
    staleTime: 60_000,
  });
  const options = new Map(extra.map((course) => [course.id, course.title]));
  for (const course of courses.data?.data ?? []) options.set(course.id, course.title);

  return (
    <fieldset
      className="flex flex-col gap-2"
      aria-describedby={error ? 'coupon-courses-error' : undefined}
    >
      <legend className="text-sm font-medium text-ink">Courses</legend>
      {courses.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border border-border p-2">
          {[...options].map(([id, title]) => (
            <li key={id}>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={selected.includes(id)}
                  onChange={(event) =>
                    onChange(
                      event.target.checked
                        ? [...selected, id]
                        : selected.filter((courseId) => courseId !== id),
                    )
                  }
                />
                {title}
              </label>
            </li>
          ))}
          {options.size === 0 && <li className="text-sm text-muted">No courses yet.</li>}
        </ul>
      )}
      {courses.isError && <p className="text-sm text-danger">Could not load the courses.</p>}
      {error && (
        <p id="coupon-courses-error" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** Creates a coupon, or edits one (only the changed fields are sent). */
export function CouponDialog({
  coupon,
  onClose,
}: {
  coupon: AdminCoupon | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [values, setValues] = useState<CouponFormValues>(() =>
    coupon ? couponToForm(coupon) : EMPTY_COUPON,
  );
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  // `codeLocked` is the server's word (any redemption, even a released one); older APIs don't
  // send it, so fall back to the usage counts.
  const used = coupon !== null && (coupon.codeLocked ?? usageCount(coupon) > 0);
  const set = <K extends keyof CouponFormValues>(key: K, value: CouponFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const save = useMutation({
    mutationFn: (next: CreateCoupon) =>
      coupon ? updateCoupon(coupon.id, couponChanges(coupon, next)) : createCoupon(next),
    onSuccess: async (saved) => {
      toast({
        variant: 'success',
        title: coupon ? 'Coupon saved' : 'Coupon created',
        description: saved.code,
      });
      onClose();
      await queryClient.invalidateQueries({ queryKey: adminCouponKeys.all });
    },
  });

  const errors: FieldErrors = { ...apiFieldErrors(save.error), ...clientErrors };
  if (isApiError(save.error, 'CONFLICT')) errors.code = save.error.message;
  const formError = isApiError(save.error, 'CONFLICT')
    ? null
    : formLevelError(save.error, SHOWN_FIELDS);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = parseCouponForm(values);
    if (!parsed.ok) {
      setClientErrors(parsed.errors);
      return;
    }
    setClientErrors({});
    if (coupon && Object.keys(couponChanges(coupon, parsed.coupon)).length === 0) {
      onClose();
      return;
    }
    save.reset();
    save.mutate(parsed.coupon);
  };

  const percent = values.type === 'PERCENT';

  return (
    <Dialog open title={coupon ? `Edit coupon ${coupon.code}` : 'New coupon'} onClose={onClose}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {formError && <Alert variant="error">{formError}</Alert>}
        <Field
          label="Code"
          required
          error={errors.code}
          hint={
            used
              ? 'This coupon has already been redeemed (even if that order was later released), so its code is locked. Create a new coupon for a different code.'
              : 'Letters, digits, - and _. Students type it at checkout.'
          }
        >
          {(field) => (
            <Input
              {...field}
              value={values.code}
              disabled={used}
              maxLength={COUPON_CODE_MAX_LENGTH}
              autoCapitalize="characters"
              spellCheck={false}
              onChange={(event) => set('code', event.target.value.toUpperCase())}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Discount type" error={errors.type}>
            {(field) => (
              <Select
                {...field}
                value={values.type}
                onChange={(event) => set('type', event.target.value as CouponType)}
              >
                <option value="PERCENT">Percentage</option>
                <option value="FIXED">Fixed amount</option>
              </Select>
            )}
          </Field>
          {percent ? (
            <Field label="Percent off" required error={errors.percentOff}>
              {(field) => (
                <Input
                  {...field}
                  inputMode="numeric"
                  value={values.percentOff}
                  onChange={(event) => set('percentOff', event.target.value)}
                />
              )}
            </Field>
          ) : (
            <Field label="Amount off (₹)" required error={errors.amountOffPaise}>
              {(field) => (
                <Input
                  {...field}
                  inputMode="decimal"
                  value={values.amountOff}
                  onChange={(event) => set('amountOff', event.target.value)}
                />
              )}
            </Field>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {percent && (
            <Field
              label="Maximum discount (₹)"
              error={errors.maxDiscountPaise}
              hint="Optional cap."
            >
              {(field) => (
                <Input
                  {...field}
                  inputMode="decimal"
                  value={values.maxDiscount}
                  onChange={(event) => set('maxDiscount', event.target.value)}
                />
              )}
            </Field>
          )}
          <Field label="Minimum price (₹)" error={errors.minOrderPaise} hint="Optional.">
            {(field) => (
              <Input
                {...field}
                inputMode="decimal"
                value={values.minOrder}
                onChange={(event) => set('minOrder', event.target.value)}
              />
            )}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts" error={errors.startsAt} hint="Optional.">
            {(field) => (
              <Input
                {...field}
                type="datetime-local"
                value={values.startsAt}
                onChange={(event) => set('startsAt', event.target.value)}
              />
            )}
          </Field>
          <Field label="Ends" error={errors.expiresAt} hint="Optional.">
            {(field) => (
              <Input
                {...field}
                type="datetime-local"
                value={values.expiresAt}
                onChange={(event) => set('expiresAt', event.target.value)}
              />
            )}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Total uses" error={errors.maxRedemptions} hint="Empty for unlimited.">
            {(field) => (
              <Input
                {...field}
                inputMode="numeric"
                value={values.maxRedemptions}
                onChange={(event) => set('maxRedemptions', event.target.value)}
              />
            )}
          </Field>
          <Field label="Uses per student" required error={errors.perUserLimit}>
            {(field) => (
              <Input
                {...field}
                inputMode="numeric"
                value={values.perUserLimit}
                onChange={(event) => set('perUserLimit', event.target.value)}
              />
            )}
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="size-4"
            checked={values.appliesToAllCourses}
            onChange={(event) => set('appliesToAllCourses', event.target.checked)}
          />
          Applies to all courses
        </label>
        {!values.appliesToAllCourses && (
          <CoursePicker
            selected={values.courseIds}
            error={errors.courseIds}
            extra={coupon?.courses ?? []}
            onChange={(ids) => set('courseIds', ids)}
          />
        )}
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="size-4"
            checked={values.isActive}
            onChange={(event) => set('isActive', event.target.checked)}
          />
          Active (students can use it)
        </label>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {coupon ? 'Save coupon' : 'Create coupon'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
