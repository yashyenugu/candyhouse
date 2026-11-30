import mongoose from 'mongoose';
import { getModelForClass, prop, modelOptions, index, ReturnModelType } from '@typegoose/typegoose';

export type PaymentOutcomeKind = 'order' | 'refund';

// What became of a paid checkout: it produced an order, or it is being refunded. Never both. The payment id
// is the _id, so whichever is written first wins without relying on an index having been built.
@modelOptions({ schemaOptions: { timestamps: true } })
// Only refunds Stripe has not accepted yet carry retryAt.
@index({ retryAt: 1 }, { sparse: true })
export class PaymentOutcome {
  // Stripe PaymentIntent id.
  @prop({ type: String, required: true })
  _id!: string;

  @prop({ type: String, required: true, enum: ['order', 'refund'] })
  kind!: PaymentOutcomeKind;

  @prop({ type: String, required: true })
  userId!: string;

  // Why the order was refused, and the HTTP status it was refused with: a repeated confirm gets the same answer.
  @prop({ type: String })
  reason?: string;

  @prop({ type: Number })
  httpStatus?: number;

  @prop({ type: Number, default: 0 })
  attempts!: number;

  // When to try the refund again.
  @prop({ type: Date })
  retryAt?: Date;

  // When Stripe accepted the refund.
  @prop({ type: Date })
  refundStartedAt?: Date;

  // When Stripe reported that the accepted refund did not reach the customer. Retrying cannot fix that.
  @prop({ type: Date })
  refundFailedAt?: Date;
}

const PaymentOutcomeModel = (mongoose.models.PaymentOutcome ||
  // eslint-disable-next-line @typescript-eslint/ban-types
  getModelForClass(PaymentOutcome)) as ReturnModelType<typeof PaymentOutcome, {}>;

export default PaymentOutcomeModel;
