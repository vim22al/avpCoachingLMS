import type { AdminPayment } from '@avp/shared';
import { RefreshCw, Undo2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { canRefund } from './labels';

/** Sync and refund buttons for one payment (also used on the order page). */
export function PaymentActions({
  payment,
  syncing,
  onSync,
  onRefund,
}: {
  payment: AdminPayment;
  syncing: boolean;
  onSync: () => void;
  onRefund: () => void;
}) {
  return (
    <span className="inline-flex flex-wrap justify-end gap-1 md:justify-start">
      <Button
        variant="ghost"
        size="sm"
        loading={syncing}
        onClick={onSync}
        aria-label={`Sync payment ${payment.gatewayPaymentId} with Razorpay`}
      >
        {!syncing && <RefreshCw aria-hidden="true" className="size-4" />}
        <span className="hidden sm:inline">Sync with Razorpay</span>
      </Button>
      {canRefund(payment) && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onRefund}
          aria-label={`Refund payment ${payment.gatewayPaymentId}`}
        >
          <Undo2 aria-hidden="true" className="size-4" />
          <span className="hidden sm:inline">Refund</span>
        </Button>
      )}
    </span>
  );
}
