import mongoose from 'mongoose';
import { backfillInventory } from '@/scripts/backfill-inventory';
import InventoryModel from '@/models/inventory.model';
import { UserModel } from '@/models/user.model';
import { clearStockDb, connectStockDb, disconnectStockDb, inventoryEvents, ledgerSum, onHandOf } from './helpers/stock-db';

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  await clearStockDb();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

// Candy documents as they were before this change, with a quantity.
const seedLegacyCandy = async (appId: string, quantity: number) => {
  const vendor = await UserModel.findOneAndUpdate(
    { appId: 'vendor-1' },
    { appId: 'vendor-1', name: 'v', email: 'v@test.dev', role: 'vendor' },
    { upsert: true, new: true },
  );
  await mongoose.connection.collection('candies').insertOne({ appId, name: appId, quantity, vendor: new mongoose.Types.ObjectId(vendor._id) });
};

describe('backfillInventory', () => {
  it('creates inventory, a ledger row and an event for every candy', async () => {
    await seedLegacyCandy('c1', 7);
    await seedLegacyCandy('c2', 0);

    expect(await backfillInventory()).toEqual({ backfilled: 2, skipped: 0 });

    expect(await onHandOf('c1')).toBe(7);
    expect(await onHandOf('c2')).toBe(0);
    expect(await ledgerSum('c1')).toBe(7);
    expect(await inventoryEvents()).toHaveLength(2);
    expect((await InventoryModel.findOne({ candyId: 'c1' }))?.vendorId).toBe('vendor-1');
  });

  it('changes nothing when run again', async () => {
    await seedLegacyCandy('c1', 7);
    await backfillInventory();

    expect(await backfillInventory()).toEqual({ backfilled: 0, skipped: 1 });
    expect(await onHandOf('c1')).toBe(7);
    expect(await inventoryEvents()).toHaveLength(1);
  });

  it('adds to stock that arrived after the deploy instead of overwriting or skipping', async () => {
    await seedLegacyCandy('c1', 7);
    await InventoryModel.create({ candyId: 'c1', vendorId: 'vendor-1', onHand: 3 });

    await backfillInventory();

    expect(await onHandOf('c1')).toBe(10);
  });

  it('skips a candy whose vendor is unknown', async () => {
    await mongoose.connection.collection('candies').insertOne({ appId: 'orphan', quantity: 1, vendor: new mongoose.Types.ObjectId() });

    expect(await backfillInventory()).toEqual({ backfilled: 0, skipped: 1 });
  });
});
