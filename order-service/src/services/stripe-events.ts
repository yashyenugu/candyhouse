import mongoose, { ClientSession } from 'mongoose';
import Stripe from 'stripe';
import { withStripe } from '@/lib/stripe';
import AwaitingOrderModel from '@/models/awaiting-order.model';
import OrderModel from '@/models/order.model';
import PaymentOutcomeModel from '@/models/payment-outcome.model';
import ProcessedStripeEventModel from '@/models/processed-stripe-event.model';
import { normalizeStatus, transitionOrder } from '@/services/order-status';
import { Status } from '@/utils/types/order';
import { Role } from '@/utils/types/user';
import { logger } from '@utils/logger';

type Change = (session: ClientSession) => Promise<void>;

const paymentIdOf = (value: string | { id: string } | null | undefined): string | undefined => (typeof value === 'string' ? value : value?.id);

// A full refund went through: finish the cancelled order, or close the refund of a refused checkout.
const onRefunded = async (charge: Stripe.Charge): Promise<Change | undefined> => {
  const paymentId = paymentIdOf(charge.payment_intent);
  // charge.refunded is also sent for partial refunds, which do not finish an order.
  if (!paymentId || !charge.refunded) return undefined;

  return async session => {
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
  if (event.type === 'charge.refunded') change = await onRefunded(event.data.object);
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
