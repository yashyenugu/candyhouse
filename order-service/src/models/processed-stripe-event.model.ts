import mongoose from 'mongoose';
import { getModelForClass, prop, modelOptions, index, ReturnModelType } from '@typegoose/typegoose';

// Stripe retries a webhook for up to three days; rows are kept far longer than that.
const RETENTION_SECONDS = 60 * 60 * 24 * 30;

// One row per handled Stripe event. The unique index makes a repeated delivery a no-op.
@modelOptions({ schemaOptions: { timestamps: { createdAt: true, updatedAt: false } } })
@index({ createdAt: 1 }, { expireAfterSeconds: RETENTION_SECONDS })
export class ProcessedStripeEvent {
  @prop({ type: String, required: true, unique: true })
  eventId!: string;

  @prop({ type: String, required: true })
  type!: string;
}

const ProcessedStripeEventModel = (mongoose.models.ProcessedStripeEvent ||
  // eslint-disable-next-line @typescript-eslint/ban-types
  getModelForClass(ProcessedStripeEvent)) as ReturnModelType<typeof ProcessedStripeEvent, {}>;

export default ProcessedStripeEventModel;
