import mongoose from 'mongoose';
import { getModelForClass, prop, modelOptions, index, ReturnModelType } from '@typegoose/typegoose';

export const SHIPMENT_STATUSES = ['pending', 'received', 'rejected'] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

// A vendor's declaration of stock on its way to the warehouse. Stock moves only when an admin receives it.
@modelOptions({ schemaOptions: { timestamps: true } })
@index({ vendorId: 1, createdAt: -1, _id: -1 })
@index({ status: 1, createdAt: -1, _id: -1 })
@index({ createdAt: -1, _id: -1 })
export class Shipment {
  readonly _id!: string;

  @prop({ type: String, required: true })
  candyId!: string;

  // The vendor's appId.
  @prop({ type: String, required: true })
  vendorId!: string;

  @prop({ type: Number, required: true, min: [1, 'A shipment needs at least one unit'] })
  expectedQty!: number;

  // What the warehouse actually counted.
  @prop({ type: Number, min: [0, 'Received quantity cannot be negative'] })
  receivedQty?: number;

  @prop({ type: String, required: true, enum: SHIPMENT_STATUSES, default: 'pending' })
  status!: ShipmentStatus;

  @prop({ type: Date })
  receivedAt?: Date;

  @prop({ type: String })
  notes?: string;

  readonly createdAt!: Date;
}

// eslint-disable-next-line @typescript-eslint/ban-types
const ShipmentModel = (mongoose.models.Shipment || getModelForClass(Shipment)) as ReturnModelType<typeof Shipment, {}>;

export default ShipmentModel;
