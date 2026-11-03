import type { CreateOrderResponse } from '@avp/shared';
import { formatPaise } from '@avp/shared';
import { useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';

type Outcome = 'success' | 'failure' | 'dismiss';

/**
 * DEVELOPMENT ONLY. With the mock payment gateway (local development and E2E tests) there is
 * no Razorpay Checkout: this dialog stands in for it. "Pay" asks the API for a signed mock
 * payment, which then goes through the real verification path.
 */
export function MockPaymentDialog({
  order,
  onOutcome,
}: {
  order: CreateOrderResponse;
  onOutcome: (outcome: Outcome) => Promise<void>;
}) {
  const [pending, setPending] = useState<Outcome | null>(null);
  const choose = (outcome: Outcome) => {
    if (pending) return;
    setPending(outcome);
    void onOutcome(outcome).finally(() => setPending(null));
  };

  return (
    <Dialog
      open
      title="Development payment"
      description={`Order ${order.orderNumber} · ${formatPaise(order.totalPaise)}`}
      onClose={() => choose('dismiss')}
      footer={
        <>
          <Button
            variant="secondary"
            loading={pending === 'failure'}
            disabled={pending !== null}
            onClick={() => choose('failure')}
          >
            Fail payment
          </Button>
          <Button
            loading={pending === 'success'}
            disabled={pending !== null}
            onClick={() => choose('success')}
          >
            Pay {formatPaise(order.totalPaise)}
          </Button>
        </>
      }
    >
      <Alert variant="warning" title="Test mode — no real money">
        The mock payment gateway is active, so this stands in for Razorpay Checkout. Choose what
        should happen to this payment.
      </Alert>
    </Dialog>
  );
}
