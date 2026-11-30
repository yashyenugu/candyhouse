import mongoose from 'mongoose';
import { ZodError } from 'zod';
import CandyModel from '@/models/candy.model';
import ProcessedEventModel from '@/models/processed-event.model';
import { UserModel } from '@/models/user.model';
import { inventoryChangedSchema } from '@/utils/schemas/candy';
import { userSchema } from '@/utils/schemas/user';
import { invalidateCandy } from '@/utils/candy-cache';
import { inventoryEvents } from '@/lib/business-metrics';

// A failure that retrying cannot fix (malformed payload, unknown candy). It goes straight to the DLQ.
export class PermanentError extends Error {}

export const isPermanentError = (error: unknown): boolean =>
  error instanceof PermanentError || error instanceof ZodError || error instanceof SyntaxError;

const isDuplicateKey = (error: unknown): boolean => (error as { code?: number })?.code === 11000;

export type InventoryResult = 'applied' | 'stale' | 'duplicate';

// Sets the displayed stock to the count order-service reports. The event id insert and the update
// commit in one transaction, so a redelivery is a no-op. Events can arrive out of order (a retried
// publish, several relay instances), so one older than what is stored is ignored. Needs a replica set.
export const handleInventoryMessage = async (value: string): Promise<InventoryResult> => {
  const { candyId, eventId, onHand, version } = inventoryChangedSchema.parse(JSON.parse(value));

  const result = await applyInventory(candyId, eventId, onHand, version);

  // Also for stale and duplicate events: an earlier delivery may have committed and then failed here.
  // A failure throws, so the event is retried.
  const candy = await CandyModel.findOne({ appId: candyId }, { _id: 1 });
  if (candy) await invalidateCandy(String(candy._id));
  inventoryEvents.inc({ result });
  return result;
};

const applyInventory = async (candyId: string, eventId: string, onHand: number, version: number): Promise<InventoryResult> => {
  const session = await mongoose.startSession();
  try {
    let result: InventoryResult = 'applied';
    await session.withTransaction(async () => {
      await ProcessedEventModel.create([{ eventId }], { session });
      // $not also matches candies that predate stockVersion.
      const updated = await CandyModel.updateOne(
        { appId: candyId, stockVersion: { $not: { $gte: version } } },
        { $set: { displayStock: onHand, stockVersion: version } },
        { session },
      );
      if (updated.matchedCount > 0) {
        result = 'applied';
        return;
      }
      if (!(await CandyModel.exists({ appId: candyId }).session(session))) {
        throw new PermanentError(`inventory event for unknown candy ${candyId}`);
      }
      result = 'stale';
    });
    return result;
  } catch (error) {
    // The id was already recorded: this is a redelivery (or a concurrent twin that won the race).
    if (isDuplicateKey(error)) return 'duplicate';
    throw error;
  } finally {
    await session.endSession();
  }
};

// Idempotent already: an upsert keyed by appId.
export const handleUserMessage = async (value: string): Promise<void> => {
  const { appId, email, name, role } = userSchema.parse(JSON.parse(value));
  await UserModel.findOneAndUpdate({ appId }, { email, name, role }, { upsert: true });
};
