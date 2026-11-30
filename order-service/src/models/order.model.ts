import { User } from './user.model';
import { getModelForClass, prop, modelOptions, pre, index, ReturnModelType } from '@typegoose/typegoose';
import type { Ref } from '@typegoose/typegoose';
import mongoose from 'mongoose';
import { Status } from '@/utils/types/order';
import { Photo } from './photo.model';

export class OrderItem {
  @prop({
    type: String,
    required: [true, 'Order item must have a candy ID'],
  })
  candy!: string;

  @prop({
    required: true,
    trim: true,
    lowercase: true,
    type: String,
  })
  name!: string;

  @prop({
    required: true,
    min: [0, 'Price must be at least 0'],
    trim: true,
    type: Number,
  })
  price!: number;

  @prop({
    required: true,

    trim: true,
    type: String,
  })
  description!: string;

  @prop({
    type: Number,
  })
  qty!: number;

  // The appId of the vendor who sold it, recorded at checkout.
  @prop({
    type: String,
    required: [true, 'Order item must have a vendor ID'],
  })
  vendorId!: string;

  @prop({
    type: Photo,
    required: true,
  })
  photo!: Photo;
}

// One order per payment, enforced by the database. Partial so orders that predate paymentId don't collide.
@index({ paymentId: 1 }, { unique: true, partialFilterExpression: { paymentId: { $type: 'string' } } })
// Match the list queries: newest first, with _id breaking ties, for one customer and for the admin.
@index({ user: 1, createdAt: -1, _id: -1 })
@index({ createdAt: -1, _id: -1 })
@index({ 'items.vendorId': 1, createdAt: -1 })
@modelOptions({
  schemaOptions: {
    timestamps: true,
  },
})
@pre<Order>(/^find/, function (next) {
  this.sort('-createdAt');
  next();
})
export class Order {
  readonly _id!: string;

  @prop({
    type: mongoose.SchemaTypes.ObjectId,
    ref: () => User,
  })
  user!: Ref<User>;

  @prop({
    enum: Status,
    default: Status.Placed,
    type: String,
  })
  status!: string;

  @prop({
    type: [OrderItem],
  })
  items!: OrderItem[];

  @prop({
    type: String,
    required: [true, 'Order item must have a address'],
    trim: true,
  })
  address!: string;

  @prop({
    type: Number,
  })
  price!: number;

  // Stripe PaymentIntent id: the natural idempotency key for checkout.
  @prop({
    type: String,
    required: [true, 'Order must have a payment id'],
  })
  paymentId!: string;

  // When Stripe reported that a refund it had accepted did not reach the customer. The money has to be
  // returned by hand.
  @prop({ type: Date })
  refundFailedAt?: Date;

  readonly createdAt!: Date;

  readonly updatedAt!: Date;
}

const OrderModel = (mongoose.models.Order || getModelForClass(Order)) as ReturnModelType<typeof Order, object>;

// const OrderModel = getModelForClass(Order);

export default OrderModel;
