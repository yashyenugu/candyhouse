import { HttpException } from '@/exceptions/HttpException';
import { PaymentRefused } from '@/exceptions/PaymentRefused';
import { withStripe } from '@/lib/stripe';
import AwaitingOrderModel from '@/models/awaiting-order.model';
import OrderModel from '@/models/order.model';
import PaymentOutcomeModel from '@/models/payment-outcome.model';
import { logger } from '@utils/logger';

const FIRST_RETRY_MS = 30 * 1000;
const MAX_RETRY_MS = 60 * 60 * 1000;

const isDuplicateKey = (error: unknown) => (error as { code?: number })?.code === 11000;

// Asks Stripe for a full refund. Resolves false if Stripe did not accept it; it is then tried again later.
// Safe to repeat and to run twice at once: Stripe never refunds more than was charged.
export const sendRefund = async (paymentId: string, now = new Date()): Promise<boolean> => {
  try {
    await withStripe(stripe => stripe.refunds.create({ payment_intent: paymentId }));
  } catch (error) {
    if ((error as { code?: string }).code !== 'charge_already_refunded') {
      const outcome = await PaymentOutcomeModel.findOneAndUpdate({ _id: paymentId, kind: 'refund' }, { $inc: { attempts: 1 } }, { new: true });
      const delay = Math.min(FIRST_RETRY_MS * 2 ** Math.max(0, (outcome?.attempts ?? 1) - 1), MAX_RETRY_MS);
      // Matching on retryAt: a refund reported as done in the meantime stays done.
      await PaymentOutcomeModel.updateOne({ _id: paymentId, retryAt: { $ne: null } }, { retryAt: new Date(now.getTime() + delay) });
      logger.error(`refund failed for payment ${paymentId} attempts=${outcome?.attempts}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }
  await PaymentOutcomeModel.updateOne({ _id: paymentId, kind: 'refund' }, { $set: { refundStartedAt: now }, $unset: { retryAt: '' } });
  return true;
};

// Retries the refunds that are due. Resolves with how many it tried.
export const retryDueRefunds = async (now = new Date(), limit = 20): Promise<number> => {
  const due = await PaymentOutcomeModel.find({ retryAt: { $lte: now } })
    .sort({ retryAt: 1 })
    .limit(limit);
  for (const { _id } of due) await sendRefund(_id, now);
  return due.length;
};

// A payment that is being refunded must never produce an order, and the other way round. Resolves true if
// this call claimed the payment for a refund.
const claimRefund = async (paymentId: string, userId: string, refusal: HttpException): Promise<boolean> => {
  // Orders placed before outcomes were recorded have no claim to collide with.
  if (await OrderModel.exists({ paymentId })) return false;
  try {
    await PaymentOutcomeModel.create({
      _id: paymentId,
      kind: 'refund',
      userId,
      reason: refusal.message,
      httpStatus: refusal.status,
      // The request sends the refund itself. This is for when it dies before doing so.
      retryAt: new Date(Date.now() + FIRST_RETRY_MS),
    });
    return true;
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    return false;
  }
};

// Refunds the payments whose time to confirm is up and that produced no order: the customer paid and the
// confirm never arrived, or never got through. Resolves with how many payments it looked at.
export const refundUnconfirmedPayments = async (now = new Date(), limit = 20): Promise<number> => {
  const due = await AwaitingOrderModel.find({ refundAt: { $lte: now } })
    .sort({ refundAt: 1 })
    .limit(limit);
  for (const { _id, userId } of due) {
    const claimed = await claimRefund(_id, userId, new HttpException(409, 'No order was confirmed for this payment in time'));
    // The claim is durable and due for retry, so the row has done its job even if sending fails now.
    await AwaitingOrderModel.deleteOne({ _id });
    if (claimed) {
      logger.warn(`payment ${_id} was never confirmed; refunding it`);
      await sendRefund(_id, now);
    }
  }
  return due.length;
};

// For a paid checkout whose transaction placed no order. An HttpException from it means the order is
// refused for good, so the money goes back. Resolves with the order if another request placed it first;
// otherwise throws the error to answer with.
export const settleFailedCheckout = async (paymentId: string, userId: string, error: unknown) => {
  if (error instanceof HttpException) await claimRefund(paymentId, userId, error);
  // Anything else (a database or network failure) may well succeed on a retry. The exception is a
  // duplicate key: a concurrent request settled this payment first.
  else if (!isDuplicateKey(error)) throw error;

  const order = await OrderModel.findOne({ paymentId });
  if (order) return order;

  const refund = await PaymentOutcomeModel.findOne({ _id: paymentId, kind: 'refund' });
  if (!refund) throw error;
  const started = Boolean(refund.refundStartedAt) || (await sendRefund(paymentId));
  throw new PaymentRefused(refund.httpStatus as number, refund.reason as string, started);
};
