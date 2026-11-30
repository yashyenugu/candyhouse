// One-off: renames the order status "pending" to "placed". Safe to re-run.
//
//   MONGO_URI='<order-service mongo uri>' yarn ts-node src/scripts/migrate-order-status.ts
import mongoose from 'mongoose';
import OrderModel from '@/models/order.model';
import { Status } from '@/utils/types/order';

export const migrateOrderStatus = async (): Promise<number> => {
  const result = await OrderModel.updateMany({ status: Status.Pending }, { $set: { status: Status.Placed } });
  return result.modifiedCount;
};

const main = async () => {
  const { MONGO_URI } = process.env;
  if (!MONGO_URI) throw new Error('MONGO_URI is not set');
  await mongoose.connect(MONGO_URI);
  try {
    console.log(`Database "${mongoose.connection.name}": ${await migrateOrderStatus()} orders moved from pending to placed.`);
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
