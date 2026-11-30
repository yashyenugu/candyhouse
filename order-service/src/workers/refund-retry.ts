import { refundUnconfirmedPayments, retryDueRefunds } from '@/services/checkout-refunds';
import { logger } from '@utils/logger';

let timer: NodeJS.Timeout | undefined;
let currentPass: Promise<unknown> | undefined;

// Sends the refunds that a confirm request could not, and refunds payments that were never confirmed. Every
// replica may run this: a refund sent twice is refused by Stripe the second time and counted as done.
export const startRefundRetries = (intervalMs = 30000): void => {
  if (timer) return;
  timer = setInterval(() => {
    // A slow pass (Stripe unreachable) must not pile up further passes behind it.
    if (currentPass) return;
    currentPass = retryDueRefunds()
      .then(() => refundUnconfirmedPayments())
      .catch(error => {
        logger.error(`refund retry pass failed: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        currentPass = undefined;
      });
  }, intervalMs);
};

// Stops scheduling passes and waits for the one running, if any.
export const stopRefundRetries = async (): Promise<void> => {
  if (timer) clearInterval(timer);
  timer = undefined;
  await currentPass;
};
