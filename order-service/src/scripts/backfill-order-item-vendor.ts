// One-off: records on each order item which vendor sold it, from the current candy catalog.
// Run after deploying. Safe to re-run: items that already name a vendor are left alone.
//
//   MONGO_URI='<order-service mongo uri>' yarn ts-node src/scripts/backfill-order-item-vendor.ts
import mongoose from 'mongoose';
import CandyModel from '@/models/candy.model';
import OrderModel from '@/models/order.model';
import { UserModel } from '@/models/user.model';

export const backfillOrderItemVendor = async (): Promise<{ updated: number; unknown: number }> => {
  const vendors = new Map<string, string | undefined>();
  const vendorOf = async (candyId: string) => {
    if (!vendors.has(candyId)) {
      const candy = await CandyModel.findOne({ appId: candyId });
      const vendor = candy ? await UserModel.findById(candy.vendor) : null;
      vendors.set(candyId, vendor?.appId);
    }
    return vendors.get(candyId);
  };

  let updated = 0;
  let unknown = 0;
  // Raw documents: older orders would not pass validation if saved through the model.
  const orders = OrderModel.collection;
  for await (const order of orders.find({ items: { $elemMatch: { vendorId: { $exists: false } } } })) {
    const items = order.items as { candy: string; vendorId?: string }[];
    let changed = false;
    for (const item of items) {
      if (item.vendorId) continue;
      const vendorId = await vendorOf(item.candy);
      if (vendorId) {
        item.vendorId = vendorId;
        changed = true;
      } else {
        unknown++;
      }
    }
    if (changed) {
      await orders.updateOne({ _id: order._id }, { $set: { items } });
      updated++;
    }
  }
  return { updated, unknown };
};

const main = async () => {
  const { MONGO_URI } = process.env;
  if (!MONGO_URI) throw new Error('MONGO_URI is not set');
  await mongoose.connect(MONGO_URI);
  try {
    const { updated, unknown } = await backfillOrderItemVendor();
    console.log(`Database "${mongoose.connection.name}": updated ${updated} orders.`);
    if (unknown > 0) console.warn(`${unknown} items refer to a candy or vendor that no longer exists; they stay without a vendor.`);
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
