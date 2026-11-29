// One-off: creates Inventory from the stock counts order-service kept on its candy copies.
// Safe to re-run: a candy that already has a backfill ledger row is skipped.
//
//   MONGO_URI='<order-service mongo uri>' yarn ts-node src/scripts/backfill-inventory.ts
import mongoose from 'mongoose';
import StockLedgerModel from '@/models/stock-ledger.model';
import InventoryModel from '@/models/inventory.model';
import OutboxModel from '@/models/outbox.model';
import { applyStockChange } from '@/services/inventory';

export const backfillInventory = async (): Promise<{ backfilled: number; skipped: number }> => {
  // Create collections and unique indexes before the first transaction.
  await Promise.all([InventoryModel.init(), StockLedgerModel.init(), OutboxModel.init()]);

  let backfilled = 0;
  let skipped = 0;
  const db = mongoose.connection;
  // Read raw documents: `quantity` is no longer part of the Candy model.
  for await (const candy of db.collection('candies').find({})) {
    const candyId = String(candy.appId);
    const quantity = Math.max(0, Number(candy.quantity) || 0);
    const vendor = await db.collection('users').findOne({ _id: candy.vendor });
    if (!vendor) {
      console.warn(`candy ${candyId} has no known vendor; skipped`);
      skipped++;
      continue;
    }

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        if (await StockLedgerModel.exists({ candyId, refType: 'backfill' }).session(session)) {
          skipped++;
          return;
        }
        // Added to whatever is there, so stock received since the deploy is kept.
        await applyStockChange(
          { candyId, delta: quantity, type: 'adjusted', refType: 'backfill', refId: candyId, vendorId: String(vendor.appId) },
          session,
        );
        backfilled++;
      });
    } finally {
      await session.endSession();
    }
  }
  return { backfilled, skipped };
};

const main = async () => {
  const { MONGO_URI } = process.env;
  if (!MONGO_URI) throw new Error('MONGO_URI is not set');
  await mongoose.connect(MONGO_URI);
  try {
    const { backfilled, skipped } = await backfillInventory();
    console.log(`Database "${mongoose.connection.name}": backfilled ${backfilled} candies, skipped ${skipped}.`);
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
