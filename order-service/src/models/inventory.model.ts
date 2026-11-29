import mongoose from 'mongoose';
import { getModelForClass, prop, modelOptions, ReturnModelType } from '@typegoose/typegoose';

// The one authoritative stock count per candy. Only services/inventory changes it.
@modelOptions({ schemaOptions: { timestamps: true } })
export class Inventory {
  @prop({ type: String, required: true, unique: true })
  candyId!: string;

  // The vendor's appId.
  @prop({ type: String, required: true })
  vendorId!: string;

  @prop({ type: Number, required: true, default: 0, min: [0, 'Stock cannot be negative'] })
  onHand!: number;

  // Goes up by one with every change, so consumers can ignore an event older than what they have.
  @prop({ type: Number, required: true, default: 0 })
  version!: number;
}

// eslint-disable-next-line @typescript-eslint/ban-types
const InventoryModel = (mongoose.models.Inventory || getModelForClass(Inventory)) as ReturnModelType<typeof Inventory, {}>;

export default InventoryModel;
