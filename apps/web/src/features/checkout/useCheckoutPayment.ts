import type { ClientPaymentFailure, CreateOrderResponse } from '@avp/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isApiError } from '../../lib/api-client';
import { errorMessage } from '../../lib/form-errors';
import { createOrder, mockPay, reportPaymentFailure, verifyPayment } from './api';
import { failureReport, loadRazorpay, toRazorpayOptions, type RazorpaySuccess } from './razorpay';

// One purchase attempt (ARCHITECTURE.md §6.1): create the order on the server → pay in Razorpay
// Checkout (or the development stand-in with the mock gateway) → send the handler's fields to
// POST /checkout/verify → the order status page polls until the server says PAID. Nothing here
// decides that a payment succeeded; the browser only passes the gateway's answer on.

export type PaymentPhase =
  /** Ready to pay (also after a failed or cancelled attempt). */
  | 'idle'
  | 'creating'
  /** Razorpay Checkout is open. */
  | 'gateway'
  /** The development payment dialog is open (mock gateway). */
  | 'mock'
  | 'verifying';

export interface PaymentProblem {
  kind: 'failed' | 'cancelled' | 'error';
  title: string;
  message: string;
  /** The API error code, when the server refused. */
  code?: string;
}

/** Refusals of POST /checkout/orders, in the student's words. */
const ORDER_ERRORS: Record<string, string> = {
  ALREADY_ENROLLED: 'You are already enrolled in this course.',
  REPURCHASE_NOT_ALLOWED: 'Your access to this course has ended and it cannot be bought again.',
  ENROLLMENT_REVOKED: 'Your access to this course was removed. Contact support for help.',
  EMAIL_NOT_VERIFIED: 'Verify your email address before buying a course.',
  PROVIDER_ERROR: 'The payment service is not responding. Please try again in a moment.',
};

function orderProblem(error: unknown): PaymentProblem {
  const code = isApiError(error) ? error.code : undefined;
  return {
    kind: 'error',
    title:
      code === 'INVALID_COUPON' ? 'The coupon can no longer be used' : 'Could not start payment',
    message: (code && ORDER_ERRORS[code]) ?? errorMessage(error),
    code,
  };
}

const CANCELLED: PaymentProblem = {
  kind: 'cancelled',
  title: 'Payment not completed',
  message: 'The payment window was closed before the payment finished. You can try again.',
};

interface Options {
  courseId: string;
  /** Called with the order id once there is something for the status page to confirm. */
  onFinished: (orderId: string) => void;
}

export function useCheckoutPayment({ courseId, onFinished }: Options) {
  const [phase, setPhase] = useState<PaymentPhase>('idle');
  const [problem, setProblem] = useState<PaymentProblem | null>(null);
  const [mockOrder, setMockOrder] = useState<CreateOrderResponse | null>(null);
  // Set synchronously so a double click can never create two orders.
  const busy = useRef(false);
  const mounted = useRef(true);
  const finishedRef = useRef(onFinished);
  useEffect(() => {
    finishedRef.current = onFinished;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const settle = useCallback((next: PaymentProblem | null) => {
    busy.current = false;
    if (!mounted.current) return;
    setMockOrder(null);
    setPhase('idle');
    setProblem(next);
  }, []);

  const report = useCallback((orderId: string, failure: ClientPaymentFailure) => {
    // Kept for support only; a failed report must not get in the student's way.
    reportPaymentFailure(orderId, failure).catch(() => undefined);
  }, []);

  /** Sends the gateway's answer to the server, then hands over to the status page. */
  const verify = useCallback(
    async (orderId: string, fields: RazorpaySuccess) => {
      if (mounted.current) setPhase('verifying');
      try {
        await verifyPayment({ orderId, ...fields });
      } catch (error) {
        if (isApiError(error, 'PAYMENT_VERIFICATION_FAILED')) {
          settle({
            kind: 'failed',
            title: 'We could not verify the payment',
            message: error.message,
            code: error.code,
          });
          return;
        }
        // Unknown outcome (e.g. the connection dropped): the status page asks the server, which
        // also hears from Razorpay directly.
      }
      busy.current = false;
      finishedRef.current(orderId);
    },
    [settle],
  );

  const openRazorpay = useCallback(
    async (order: CreateOrderResponse) => {
      const options = order.razorpay;
      if (!options) return;
      let Razorpay;
      try {
        Razorpay = await loadRazorpay();
      } catch {
        report(order.orderId, { reason: 'checkout_load_failed' });
        settle({
          kind: 'error',
          title: 'Could not open the payment form',
          message:
            'Check your connection (or turn off a blocker for checkout.razorpay.com) and try again.',
        });
        return;
      }
      // Checkout fires one of: the success handler, payment.failed, or (closed) ondismiss.
      let settled = false;
      const checkout = new Razorpay(
        toRazorpayOptions(options, {
          handler: (response) => {
            if (settled) return;
            settled = true;
            void verify(order.orderId, {
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
          },
          modal: {
            ondismiss: () => {
              if (settled) return;
              settled = true;
              report(order.orderId, { reason: 'dismissed' });
              settle(CANCELLED);
            },
          },
        }),
      );
      checkout.on('payment.failed', (event) => {
        if (settled) return;
        settled = true;
        report(order.orderId, failureReport(event));
        settle({
          kind: 'failed',
          title: 'Payment failed',
          message:
            event.error?.description ??
            'Your payment did not go through. No money was taken for this attempt.',
        });
        checkout.close();
      });
      if (mounted.current) setPhase('gateway');
      checkout.open();
    },
    [report, settle, verify],
  );

  /** Creates the order and opens the payment form. Ignored while an attempt is running. */
  const pay = useCallback(
    async (couponCode?: string) => {
      if (busy.current) return;
      busy.current = true;
      setProblem(null);
      setPhase('creating');
      let order: CreateOrderResponse;
      try {
        order = await createOrder({ courseId, couponCode });
      } catch (error) {
        settle(orderProblem(error));
        return;
      }
      if (order.razorpay === null) {
        // Nothing to pay (100 % coupon): the server has already enrolled the student.
        busy.current = false;
        finishedRef.current(order.orderId);
        return;
      }
      if (order.razorpay.gateway === 'mock') {
        if (!mounted.current) return;
        setMockOrder(order);
        setPhase('mock');
        return;
      }
      await openRazorpay(order);
    },
    [courseId, openRazorpay, settle],
  );

  /** The development dialog's buttons (mock gateway only). */
  const mockOutcome = useCallback(
    async (outcome: 'success' | 'failure' | 'dismiss') => {
      const order = mockOrder;
      if (!order) return;
      if (outcome === 'dismiss') {
        report(order.orderId, { reason: 'dismissed' });
        settle(CANCELLED);
        return;
      }
      try {
        const result = await mockPay(order.orderId, outcome);
        if (outcome === 'success' && result.verify) {
          setMockOrder(null);
          await verify(order.orderId, result.verify);
          return;
        }
        settle({
          kind: 'failed',
          title: 'Payment failed',
          message: 'The development payment was declined. No money was taken.',
        });
      } catch (error) {
        settle({ kind: 'error', title: 'Payment failed', message: errorMessage(error) });
      }
    },
    [mockOrder, report, settle, verify],
  );

  return { phase, problem, mockOrder, pay, mockOutcome, busy: phase !== 'idle' };
}
