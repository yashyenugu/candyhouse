import mongoose from 'mongoose';
import { getModelForClass, prop, modelOptions, index, ReturnModelType } from '@typegoose/typegoose';

// Written in the same transaction as the change it announces; published by workers/outbox-relay.
@modelOptions({ schemaOptions: { timestamps: true } })
@index({ status: 1, createdAt: 1 })
export class Outbox {
  readonly _id!: string;

  @prop({ type: String, required: true })
  topic!: string;

  @prop({ type: mongoose.SchemaTypes.Mixed, required: true })
  messages!: unknown;

  // pending | sent
  @prop({ type: String, default: 'pending' })
  status!: string;

  // Failed publish attempts so far.
  @prop({ type: Number, default: 0 })
  attempts!: number;

  @prop({ type: String })
  lastError?: string;

  // Set while a relay instance holds the row; after the lease timeout any instance may take it.
  @prop({ type: Date })
  leasedAt?: Date;

  @prop({ type: Date })
  sentAt?: Date;

  // The request that caused the event and its trace, carried on to the consumer.
  @prop({ type: String })
  requestId?: string;

  @prop({ type: mongoose.SchemaTypes.Mixed })
  trace?: Record<string, string>;

  readonly createdAt!: Date;

  readonly updatedAt!: Date;
}

// eslint-disable-next-line @typescript-eslint/ban-types
const OutboxModel = (mongoose.models.Outbox || getModelForClass(Outbox)) as ReturnModelType<typeof Outbox, {}>;

export default OutboxModel;
