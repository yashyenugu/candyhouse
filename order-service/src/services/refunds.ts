import { HttpException } from '@/exceptions/HttpException';
import { withStripe } from '@/lib/stripe';
import OrderModel from '@/models/order.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import { Status } from '@/utils/types/order';
import { logger } from '@utils/logger';

// Starts a full refund for a cancelled order and records how far it got. Call it after the
// cancellation has committed: Stripe must never be called inside a database transaction.
//
// Stripe never refunds more than was charged, so calling this again after a failure is safe.
export const refundOrder = async (orderId: string): Promise<void> => {
  const order = await OrderModel.findById(orderId);
  // Orders from before payment ids were stored have nothing to refund automatically.
  if (!order?.paymentId || order.status !== Status.Cancelled) return;

  let next = Status.RefundPending;
  try {
    await withStripe(stripe => stripe.refunds.create({ payment_intent: order.paymentId }));
  } catch (error) {
    if ((error as { code?: string }).code === 'charge_already_refunded') {
      next = Status.Refunded;
    } else {
      logger.error(`refund failed for order ${orderId}: ${error instanceof Error ? error.message : String(error)}`);
      // A zero delta keeps "ledger sum equals stock" true while leaving a trace of the failure.
      await StockLedgerModel.insertMany(
        [...new Set(order.items.map(item => item.candy))].map(candyId => ({
          candyId,
          type: 'refund_failed',
          delta: 0,
          refType: 'order',
          refId: orderId,
        })),
      );
      throw new HttpException(500, 'The order is cancelled, but the refund could not be started. An administrator can retry it.');
    }
  }

  // Only from "cancelled": Stripe's webhook may already have marked the order refunded.
  await OrderModel.updateOne({ _id: orderId, status: Status.Cancelled }, { status: next });
};
