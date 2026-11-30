import mongoose from 'mongoose';
import { getModelForClass, prop, index, ReturnModelType } from '@typegoose/typegoose';

// A payment Stripe reports as succeeded that may still have no order. It is removed once the time to
// confirm is up, after the payment is refunded if nothing was ordered with it.
@index({ refundAt: 1 })
export class AwaitingOrder {
  // Stripe PaymentIntent id.
  @prop({ type: String, required: true })
  _id!: string;

  @prop({ type: String, required: true })
  userId!: string;

  @prop({ type: Date, required: true })
  refundAt!: Date;
}

const AwaitingOrderModel = (mongoose.models.AwaitingOrder ||
  // eslint-disable-next-line @typescript-eslint/ban-types
  getModelForClass(AwaitingOrder)) as ReturnModelType<typeof AwaitingOrder, {}>;

export default AwaitingOrderModel;
