// Announces every candy again, so order-service's catalog catches up with edits it never heard about.
// Safe to re-run.
//
//   MONGO_URI='<product-service mongo uri>' KAFKA_URL='<broker>' yarn ts-node -r tsconfig-paths/register src/scripts/republish-candies.ts
import mongoose from 'mongoose';
import { producer } from '@/lib/kafka';
import { publishCandy } from '@/lib/candy-events';
import CandyModel from '@/models/candy.model';
import { UserModel } from '@/models/user.model';

export const republishCandies = async (): Promise<{ published: number; skipped: number }> => {
  const result = { published: 0, skipped: 0 };
  for await (const candy of CandyModel.find().select('+photo.publicId').cursor()) {
    const vendor = await UserModel.findById(candy.vendor);
    if (!vendor) {
      console.warn(`candy ${candy.appId} skipped: its vendor is unknown`);
      result.skipped++;
      continue;
    }
    await publishCandy(candy, vendor.appId);
    result.published++;
  }
  return result;
};

const main = async () => {
  const { MONGO_URI } = process.env;
  if (!MONGO_URI) throw new Error('MONGO_URI is not set');
  await mongoose.connect(MONGO_URI);
  try {
    const { published, skipped } = await republishCandies();
    console.log(`Database "${mongoose.connection.name}": published ${published} candies, skipped ${skipped}.`);
  } finally {
    await producer.disconnect();
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
