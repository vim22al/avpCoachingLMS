import type { AdminPayment, CreateRefundRequest, EnrollmentAction } from '@avp/shared';
import { createRefundRequestSchema, formatPaise } from '@avp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Field, Input, Textarea } from '../../components/ui/Input';
import { useToast } from '../../hooks/useToast';
import { isApiError } from '../../lib/api-client';
import {
  apiFieldErrors,
  errorMessage,
  zodFieldErrors,
  type FieldErrors,
} from '../../lib/form-errors';
import { paiseToRupees, rupeesToPaise } from '../../lib/money';
import { createRefund } from './api';
import { adminOrderKeys } from './query-keys';

/** A random key for one refund request; repeating the request with it can't refund twice. */
export function newIdempotencyKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Answers after which no refund can come of the request's key, so trying again needs a new one
 * (the server would answer "already requested" to the old key). 400: rejected before anything
 * was stored. 409 ILLEGAL_STATE: the payment can't be refunded right now, or Razorpay refused
 * the refund and it was recorded as failed. Not after 409 CONFLICT (a refund with this key
 * exists), a network error, a timeout or a 5xx: the request may have gone through, and the
 * same key keeps the retry from refunding twice.
 */
function settledAsNotRefunded(error: unknown): boolean {
  return isApiError(error, 'VALIDATION_ERROR', 'ILLEGAL_STATE');
}

/** What the refund's answer means, for the admin. */
function refundError(error: unknown): {
  variant: 'error' | 'warning';
  title: string;
  message: string;
} {
  if (isApiError(error, 'PROVIDER_ERROR')) {
    return {
      variant: 'warning',
      title: 'Outcome unknown — do not refund again',
      message: `${error.message} The payment will be reconciled with Razorpay automatically; use “Sync with Razorpay” to check sooner.`,
    };
  }
  if (isApiError(error, 'CONFLICT')) {
    return {
      variant: 'error',
      title: 'Already requested',
      message: 'This refund was already requested. Close this dialog and check the payment.',
    };
  }
  if (isApiError(error, 'ILLEGAL_STATE')) {
    return { variant: 'error', title: 'Refund not possible', message: error.message };
  }
  return { variant: 'error', title: 'Could not refund', message: errorMessage(error) };
}

/**
 * Refunds all or part of a captured payment. One idempotency key is made when the dialog
 * opens and reused for every submit, so a double click or a retry after a timeout can never
 * create a second refund. Only an answer that settles the attempt as not refunded (e.g. Razorpay
 * refused it) brings a new key, so the admin can try again from the same dialog.
 */
export function RefundDialog({ payment, onClose }: { payment: AdminPayment; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const remainder = payment.refundablePaise;
  const [amount, setAmount] = useState(paiseToRupees(remainder));
  const [reason, setReason] = useState('');
  const [action, setAction] = useState<EnrollmentAction | null>(null);
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const sending = useRef(false);

  const refund = useMutation({
    mutationFn: (input: CreateRefundRequest) => createRefund(payment.id, input),
    onSuccess: async ({ refund: created }) => {
      toast({
        variant: 'success',
        title: created.status === 'PROCESSED' ? 'Refund processed' : 'Refund requested',
        description: `${formatPaise(created.amountPaise)} to ${payment.user.name}`,
      });
      onClose();
      await queryClient.invalidateQueries({ queryKey: adminOrderKeys.all });
    },
    onError: async (error) => {
      if (settledAsNotRefunded(error)) setIdempotencyKey(newIdempotencyKey());
      // A 502 left a PENDING refund behind; show it.
      if (isApiError(error, 'PROVIDER_ERROR')) {
        await queryClient.invalidateQueries({ queryKey: adminOrderKeys.all });
      }
    },
    onSettled: () => {
      sending.current = false;
    },
  });

  const parsedAmount = rupeesToPaise(amount);
  const amountPaise = parsedAmount.ok ? parsedAmount.paise : null;
  const full =
    amountPaise !== null && payment.amountRefundedPaise + amountPaise >= payment.amountPaise;
  // Revoke on a full refund, keep on a partial one — unless the admin chose otherwise (D6).
  const enrollmentAction: EnrollmentAction = action ?? (full ? 'REVOKE' : 'KEEP');

  const errors = { ...apiFieldErrors(refund.error), ...clientErrors };
  const failure =
    refund.error && !isApiError(refund.error, 'VALIDATION_ERROR')
      ? refundError(refund.error)
      : null;

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current) return;
    const problems: FieldErrors = {};
    if (!parsedAmount.ok) problems.amountPaise = parsedAmount.message;
    else if (amountPaise === null || amountPaise < 1)
      problems.amountPaise = 'Enter the amount to refund';
    else if (amountPaise > remainder) {
      problems.amountPaise = `At most ${formatPaise(remainder)} can be refunded`;
    }
    const parsed = createRefundRequestSchema.safeParse({
      amountPaise: amountPaise ?? 0,
      reason,
      enrollmentAction,
      idempotencyKey,
    });
    if (!parsed.success || Object.keys(problems).length > 0) {
      setClientErrors({ ...(parsed.success ? {} : zodFieldErrors(parsed.error)), ...problems });
      return;
    }
    setClientErrors({});
    sending.current = true;
    refund.mutate(parsed.data);
  };

  return (
    <Dialog
      open
      title="Refund payment"
      description={`${payment.orderNumber} · ${payment.user.name} · paid ${formatPaise(payment.amountPaise)}${
        payment.amountRefundedPaise > 0
          ? `, ${formatPaise(payment.amountRefundedPaise)} already refunded`
          : ''
      }`}
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {failure && (
          <Alert variant={failure.variant} title={failure.title}>
            {failure.message}
          </Alert>
        )}
        <Field
          label="Amount (₹)"
          required
          error={errors.amountPaise}
          hint={`Up to ${formatPaise(remainder)}.`}
        >
          {(field) => (
            <Input
              {...field}
              inputMode="decimal"
              className="sm:w-48"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          )}
        </Field>
        <Field label="Reason" required error={errors.reason} hint="Kept in the audit log.">
          {(field) => (
            <Textarea
              {...field}
              rows={3}
              maxLength={255}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium text-ink">Course access</legend>
          <label className="flex items-start gap-2 text-sm text-ink">
            <input
              type="radio"
              name="enrollmentAction"
              className="mt-0.5 size-4"
              checked={enrollmentAction === 'REVOKE'}
              onChange={() => setAction('REVOKE')}
            />
            Remove the student’s access to the course (and revoke its certificate, if any)
          </label>
          <label className="flex items-start gap-2 text-sm text-ink">
            <input
              type="radio"
              name="enrollmentAction"
              className="mt-0.5 size-4"
              checked={enrollmentAction === 'KEEP'}
              onChange={() => setAction('KEEP')}
            />
            Keep the student’s access
          </label>
          <p className="text-sm text-muted">
            {full
              ? 'This is a full refund, so access is removed by default.'
              : 'This is a partial refund, so access is kept by default.'}
          </p>
        </fieldset>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" loading={refund.isPending}>
            Refund {amountPaise !== null && amountPaise > 0 ? formatPaise(amountPaise) : ''}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
