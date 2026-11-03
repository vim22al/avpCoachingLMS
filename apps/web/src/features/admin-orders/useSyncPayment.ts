import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../hooks/useToast';
import { errorMessage } from '../../lib/form-errors';
import { syncPayment } from './api';
import { PAYMENT_STATUS_LABELS } from './labels';
import { adminOrderKeys } from './query-keys';

/** "Sync with Razorpay": re-reads one payment (and its refunds) from the gateway. */
export function useSyncPayment() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: syncPayment,
    onSuccess: async (payment) => {
      toast({
        variant: 'success',
        title: 'Synced with Razorpay',
        description: `${payment.gatewayPaymentId}: ${PAYMENT_STATUS_LABELS[payment.status]}`,
      });
      await queryClient.invalidateQueries({ queryKey: adminOrderKeys.all });
    },
    onError: (error) =>
      toast({
        variant: 'error',
        title: 'Could not sync the payment',
        description: errorMessage(error),
      }),
  });
}
