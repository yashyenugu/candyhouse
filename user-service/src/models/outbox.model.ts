import mongoose, { ClientSession } from "mongoose";
import { getModelForClass, index, modelOptions, prop, Severity } from "@typegoose/typegoose";
import { currentRequestId } from "../lib/context";
import { captureTraceContext } from "../lib/tracing";

export const SENT_ROW_RETENTION_SECONDS = 7 * 24 * 60 * 60;

// Written in the same transaction as the change it announces; published by workers/outbox-relay.
@modelOptions({ schemaOptions: { timestamps: true }, options: { allowMixed: Severity.ALLOW } })
// The relay reads the oldest pending row.
@index({ status: 1, createdAt: 1, _id: 1 })
// MongoDB deletes a row a week after it was published. A pending row has no sentAt, so it never expires.
@index({ sentAt: 1 }, { expireAfterSeconds: SENT_ROW_RETENTION_SECONDS })
export class Outbox {
  @prop({ type: String, required: true })
  topic!: string;

  @prop({ type: mongoose.SchemaTypes.Mixed, required: true })
  messages!: unknown;

  // pending | sent
  @prop({ type: String, default: "pending" })
  status!: string;

  // Failed publish attempts so far.
  @prop({ type: Number, default: 0 })
  attempts!: number;

  @prop({ type: String })
  lastError?: string;

  // Which relay is publishing the row, and since when (renewed while the send is in progress).
  @prop({ type: String })
  leasedBy?: string;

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

export const OutboxModel = getModelForClass(Outbox);

// Announces a user. Must run inside the transaction that writes the user. toJSON leaves the password
// hash out, so it never reaches the outbox or Kafka.
export const addUserEvent = async (user: { appId: string }, session: ClientSession): Promise<void> => {
  await OutboxModel.create(
    [
      {
        topic: "user",
        messages: [{ key: user.appId, value: JSON.stringify(user) }],
        requestId: currentRequestId(),
        trace: captureTraceContext(),
      },
    ],
    { session }
  );
};
