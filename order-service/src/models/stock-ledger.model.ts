import mongoose from 'mongoose';
import { getModelForClass, prop, index, ReturnModelType } from '@typegoose/typegoose';

// refund_failed moves no stock (delta 0): it records that a cancelled order's refund did not start.
export const STOCK_CHANGE_TYPES = ['received', 'sold', 'returned', 'adjusted', 'refund_failed'] as const;
export type StockChangeType = (typeof STOCK_CHANGE_TYPES)[number];

// Append-only: one row per stock change. For every candy, the sum of deltas equals Inventory.onHand.
@index({ candyId: 1, at: -1 })
export class StockLedger {
  @prop({ type: String, required: true })
  candyId!: string;

  @prop({ type: String, required: true, enum: STOCK_CHANGE_TYPES })
  type!: StockChangeType;

  @prop({ type: Number, required: true })
  delta!: number;

  // What caused the change, e.g. "order" and the order id.
  @prop({ type: String, required: true })
  refType!: string;

  @prop({ type: String, required: true })
  refId!: string;

  @prop({ type: Date, required: true, default: () => new Date() })
  at!: Date;
}

// eslint-disable-next-line @typescript-eslint/ban-types
const StockLedgerModel = (mongoose.models.StockLedger || getModelForClass(StockLedger)) as ReturnModelType<typeof StockLedger, {}>;

export default StockLedgerModel;
