import mongoose, { ClientSession } from 'mongoose';
import Stripe from 'stripe';
import { refundsFailed } from '@/lib/business-metrics';
import { withStripe } from '@/lib/stripe';
import AwaitingOrderModel from '@/models/awaiting-order.model';
import OrderModel from '@/models/order.model';
import PaymentOutcomeModel from '@/models/payment-outcome.model';
import ProcessedStripeEventModel from '@/models/processed-stripe-event.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import { normalizeStatus, transitionOrder } from '@/services/order-status';
import { Status } from '@/utils/types/order';
import { Role } from '@/utils/types/user';
import { logger } from '@utils/logger';

type Change = (session: ClientSession) => Promise<void>;

const paymentIdOf = (value: string | { id: string } | null | undefined): string | undefined => (typeof value === 'string' ? value : value?.id);

// A full refund went through: finish the cancelled order, or close the refund of a refused checkout.
const onRefunded = async (charge: Stripe.Charge, reportedAt: Date): Promise<Change | undefined> => {
  const paymentId = paymentIdOf(charge.payment_intent);
  // charge.refunded is also sent for partial refunds, which do not finish an order.
  if (!paymentId || !charge.refunded) return undefined;

  return async session => {
    // Delivered late: it describes the refund as it was before Stripe reported it failed.
    if (await OrderModel.exists({ paymentId, refundFailedAt: { $gte: reportedAt } }).session(session)) return;

    const result = await OrderModel.updateOne(
      // "cancelled" too: Stripe can report back before our own status update lands.
      { paymentId, status: { $in: [Status.Cancelled, Status.RefundPending] } },
      { status: Status.Refunded },
      { session },
    );
    if (result.matchedCount > 0) return;

    // No longer due for a retry: Stripe has it, even if our own record of that was lost.
    const refused = await PaymentOutcomeModel.updateOne(
      { _id: paymentId, kind: 'refund' },
      [{ $set: { refundStartedAt: { $ifNull: ['$refundStartedAt', '$$NOW'] } } }, { $unset: 'retryAt' }],
      { session },
    );
    if (refused.matchedCount === 0) logger.warn(`refund for ${paymentId} matched no cancelled order or refused checkout`);
  };
};

// A refund Stripe had accepted did not go through, for instance because the card was closed. An order goes
// back to "refund_pending" for someone to pay the customer another way.
const onRefundFailed = async (refund: Stripe.Refund, reportedAt: Date): Promise<Change | undefined> => {
  const paymentId = paymentIdOf(refund.payment_intent);
  if (!paymentId || refund.status !== 'failed') return undefined;
  const reason = refund.failure_reason ?? 'unknown';

  return async session => {
    const order = await OrderModel.findOne({ paymentId }).session(session);
    if (order) {
      // Several events describe one failure: record it once.
      if (order.refundFailedAt) return;
      const refunding = [Status.Cancelled, Status.RefundPending, Status.Refunded].includes(order.status as Status);
      await OrderModel.updateOne({ _id: order._id }, { refundFailedAt: reportedAt, ...(refunding && { status: Status.RefundPending }) }, { session });
      await StockLedgerModel.insertMany(
        [...new Set(order.items.map(item => item.candy))].map(candyId => ({
          candyId,
          type: 'refund_failed',
          delta: 0,
          refType: 'order',
          refId: String(order._id),
        })),
        { session },
      );
    } else {
      const outcome = await PaymentOutcomeModel.updateOne(
        { _id: paymentId, kind: 'refund', refundFailedAt: null },
        { $set: { refundFailedAt: reportedAt }, $unset: { retryAt: '' } },
        { session },
      );
      if (outcome.matchedCount === 0) return;
    }
    refundsFailed.inc();
    logger.error(`refund for payment ${paymentId} failed (${reason}); the customer has to be paid another way`);
  };
};

// The payment failed: an order still waiting to be packed is cancelled and its stock returned.
const onPaymentFailed = async (intent: Stripe.PaymentIntent): Promise<Change | undefined> => {
  const order = await OrderModel.findOne({ paymentId: intent.id });
  if (!order || normalizeStatus(order.status) !== Status.Placed) return undefined;

  // Stripe does not deliver events in order. A declined attempt can arrive after a later attempt
  // succeeded, so ask for the payment's current state before cancelling a paid order.
  const current = await withStripe(stripe => stripe.paymentIntents.retrieve(intent.id));
  if (current.status === 'succeeded' || current.status === 'processing') return undefined;

  return async session => {
    const fresh = await OrderModel.findOne({ paymentId: intent.id }).session(session);
    if (!fresh || normalizeStatus(fresh.status) !== Status.Placed) return;
    await transitionOrder(String(fresh._id), Status.Cancelled, { _id: null, role: Role.Admin }, session);
  };
};

const DEFAULT_CONFIRM_MINUTES = 30;

// How long a paid customer has to confirm before the money goes back.
const confirmWindowMs = (): number => {
  const minutes = Number(process.env.UNCONFIRMED_PAYMENT_REFUND_MINUTES);
  return (minutes > 0 ? minutes : DEFAULT_CONFIRM_MINUTES) * 60 * 1000;
};

// The money arrived. The order is placed by the confirm request; if that never happens, a worker refunds.
const onPaymentSucceeded = async (intent: Stripe.PaymentIntent): Promise<Change | undefined> => {
  const { userId, cart } = intent.metadata ?? {};
  // Only payments started by this service are ever refunded: the Stripe account may take others.
  if (!userId || !cart) return undefined;

  return async session => {
    await AwaitingOrderModel.updateOne(
      { _id: intent.id },
      { $setOnInsert: { userId, refundAt: new Date(Date.now() + confirmWindowMs()) } },
      { upsert: true, session },
    );
  };
};

// Applies a verified event at most once. Recording the event id and making the change commit
// together, so a failure leaves nothing behind and Stripe's retry gets a clean run.
export const handleStripeEvent = async (event: Stripe.Event): Promise<'processed' | 'duplicate' | 'ignored'> => {
  if (await ProcessedStripeEventModel.exists({ eventId: event.id })) return 'duplicate';

  let change: Change | undefined;
  // Stripe stamps every event; one without a time is taken to be new.
  const reportedAt = event.created ? new Date(event.created * 1000) : new Date();
  if (event.type === 'charge.refunded') change = await onRefunded(event.data.object, reportedAt);
  else if (event.type === 'refund.failed' || event.type === 'refund.updated' || event.type === 'charge.refund.updated')
    change = await onRefundFailed(event.data.object, reportedAt);
  else if (event.type === 'payment_intent.succeeded') change = await onPaymentSucceeded(event.data.object);
  else if (event.type === 'payment_intent.payment_failed') change = await onPaymentFailed(event.data.object);
  if (!change) return 'ignored';

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await ProcessedStripeEventModel.create([{ eventId: event.id, type: event.type }], { session });
      await change?.(session);
    });
    return 'processed';
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return 'duplicate';
    throw error;
  } finally {
    await session.endSession();
  }
};
