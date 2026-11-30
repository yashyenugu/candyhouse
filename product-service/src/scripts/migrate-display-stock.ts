// One-off: renames candy.quantity to candy.displayStock. Safe to re-run.
//
//   MONGO_URI='<product-service mongo uri>' yarn ts-node src/scripts/migrate-display-stock.ts
import mongoose from 'mongoose';

export const migrateDisplayStock = async (): Promise<{ renamed: number; dropped: number }> => {
  const candies = mongoose.connection.collection('candies');
  const renamed = await candies.updateMany(
    { quantity: { $exists: true }, displayStock: { $exists: false } },
    { $rename: { quantity: 'displayStock' } },
  );
  // A candy that already received an inventory event has the newer value; just drop the old field.
  const dropped = await candies.updateMany({ quantity: { $exists: true } }, { $unset: { quantity: '' } });
  return { renamed: renamed.modifiedCount, dropped: dropped.modifiedCount };
};

const main = async () => {
  const { MONGO_URI } = process.env;
  if (!MONGO_URI) throw new Error('MONGO_URI is not set');
  await mongoose.connect(MONGO_URI);
  try {
    const { renamed, dropped } = await migrateDisplayStock();
    console.log(`Database "${mongoose.connection.name}": renamed ${renamed} candies, dropped a stale field on ${dropped}.`);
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
