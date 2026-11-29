// One-off migration for the legacy cleanup. Safe to re-run. Stop order-service first, then:
//
//   MONGO_URI='<order-service mongo uri>' yarn ts-node src/scripts/migrate-rename-itemsincart.ts
//
// For every order it renames items[].itemsInCart to items[].qty, drops the unused items[].quantity,
// and removes the coinsRedeemed, bank and appliedCoupon fields.
//
// It rewrites each document through the raw collection: $rename cannot reach into arrays, and
// OrderModel would silently drop updates to fields that are no longer in its schema.
import mongoose from 'mongoose';

type Item = Record<string, unknown>;

const legacyOrders = {
  $or: ['items.itemsInCart', 'items.quantity', 'coinsRedeemed', 'bank', 'appliedCoupon'].map(field => ({ [field]: { $exists: true } })),
};

const migrateItem = (legacy: Item): Item => {
  const item = { ...legacy };
  if (item.qty === undefined && item.itemsInCart !== undefined) item.qty = item.itemsInCart;
  delete item.itemsInCart;
  delete item.quantity;
  return item;
};

const migrate = async (): Promise<void> => {
  const { MONGO_URI } = process.env;
  if (!MONGO_URI) throw new Error('MONGO_URI is not set');

  await mongoose.connect(MONGO_URI);
  try {
    const orders = mongoose.connection.collection('orders');
    let migrated = 0;
    let itemsWithoutQty = 0;

    for await (const order of orders.find(legacyOrders)) {
      const update: Record<string, unknown> = { $unset: { coinsRedeemed: '', bank: '', appliedCoupon: '' } };
      if (Array.isArray(order.items)) {
        const items = (order.items as Item[]).map(migrateItem);
        itemsWithoutQty += items.filter(item => item.qty === undefined).length;
        update.$set = { items };
      }
      await orders.updateOne({ _id: order._id }, update);
      migrated++;
    }

    console.log(`Database "${mongoose.connection.name}": migrated ${migrated} of ${await orders.countDocuments()} orders.`);
    if (itemsWithoutQty > 0) console.warn(`${itemsWithoutQty} order items had no units-bought value to carry over; check them by hand.`);
  } finally {
    await mongoose.disconnect();
  }
};

migrate().catch(error => {
  console.error(error);
  process.exit(1);
});
