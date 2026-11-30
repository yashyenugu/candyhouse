import { ClientSession } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import InventoryModel from '@/models/inventory.model';
import OutboxModel from '@/models/outbox.model';
import StockLedgerModel, { StockChangeType } from '@/models/stock-ledger.model';
import { currentRequestId } from '@/lib/context';
import { captureTraceContext } from '@/lib/tracing';

export const INVENTORY_TOPIC = 'inventory.changed';

export interface StockChange {
  candyId: string;
  // Positive adds stock, negative removes it.
  delta: number;
  type: StockChangeType;
  refType: string;
  refId: string;
  // Needed only if this change may be the first one for the candy.
  vendorId?: string;
}

// The single way stock changes. Must run inside a transaction: the count, the ledger row and the
// event announcing it commit together or not at all.
//
// Returns the new inventory, or null if removing stock and not enough is left (nothing is written).
export const applyStockChange = async (change: StockChange, session: ClientSession) => {
  const { candyId, delta, type, refType, refId, vendorId } = change;

  const removing = delta < 0;
  const inventory = await InventoryModel.findOneAndUpdate(
    // The condition makes the decrement atomic: it matches only while enough is left.
    removing ? { candyId, onHand: { $gte: -delta } } : { candyId },
    { $inc: { onHand: delta, version: 1 }, ...(vendorId && !removing ? { $setOnInsert: { vendorId } } : {}) },
    { session, new: true, upsert: !removing && Boolean(vendorId) },
  );

  if (!inventory) {
    if (removing) return null;
    throw new Error(`no inventory for candy ${candyId}`);
  }

  const at = new Date();
  // With a session, create() needs an array or the session is ignored.
  await StockLedgerModel.create([{ candyId, type, delta, refType, refId, at }], { session });

  const event = { candyId, eventId: uuidv4(), delta, onHand: inventory.onHand, version: inventory.version, at };
  const outbox = {
    topic: INVENTORY_TOPIC,
    messages: [{ key: candyId, value: JSON.stringify(event) }],
    status: 'pending',
    requestId: currentRequestId(),
    trace: captureTraceContext(),
  };
  await OutboxModel.create([outbox], { session });

  return inventory;
};
