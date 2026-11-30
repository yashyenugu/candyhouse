import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import CandyModel from '@/models/candy.model';
import ProcessedEventModel from '@/models/processed-event.model';
import { handleInventoryMessage, handleUserMessage, isPermanentError } from '@/consumers/message-handlers';
import { migrateDisplayStock } from '@/scripts/migrate-display-stock';

jest.mock('@/utils/redis', () => ({ invalidateCache: jest.fn().mockResolvedValue(undefined) }));

let replset: MongoMemoryReplSet;

const stockOf = async (appId: string) => (await CandyModel.findOne({ appId }))?.displayStock;
const event = (fields: Record<string, unknown> = {}) =>
  JSON.stringify({ candyId: 'candy-1', eventId: 'e1', delta: -2, onHand: 8, version: 1, at: new Date().toISOString(), ...fields });

beforeAll(async () => {
  replset = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replset.getUri());
  await Promise.all([CandyModel.init(), ProcessedEventModel.init()]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await replset.stop();
});

beforeEach(async () => {
  await Promise.all([CandyModel.deleteMany({}), ProcessedEventModel.deleteMany({})]);
  await CandyModel.create({
    name: 'gummy',
    description: 'd',
    price: 2,
    appId: 'candy-1',
    vendor: new mongoose.Types.ObjectId(),
    photo: { url: 'u', publicId: 'p' },
  });
});

describe('handleInventoryMessage', () => {
  it('starts a candy at zero and sets the count the event reports', async () => {
    expect(await stockOf('candy-1')).toBe(0);
    expect(await handleInventoryMessage(event())).toBe('applied');
    expect(await stockOf('candy-1')).toBe(8);
  });

  it('ignores a duplicate event', async () => {
    await handleInventoryMessage(event());
    await CandyModel.updateOne({ appId: 'candy-1' }, { displayStock: 3 });

    expect(await handleInventoryMessage(event())).toBe('duplicate');
    expect(await stockOf('candy-1')).toBe(3);
  });

  it('ignores an event older than the one already applied', async () => {
    await handleInventoryMessage(event({ eventId: 'e2', version: 2, onHand: 5 }));

    expect(await handleInventoryMessage(event({ eventId: 'e1', version: 1, onHand: 8 }))).toBe('stale');
    expect(await stockOf('candy-1')).toBe(5);
  });

  it('ends on the newest count whatever order concurrent events arrive in', async () => {
    const events = [4, 1, 5, 2, 3].map(version => event({ eventId: `e${version}`, version, onHand: 100 - version }));

    await Promise.all(events.map(handleInventoryMessage));

    expect(await stockOf('candy-1')).toBe(95);
  });

  it('applies to a candy saved before versions existed', async () => {
    await CandyModel.collection.updateOne({ appId: 'candy-1' }, { $unset: { stockVersion: '' } });

    expect(await handleInventoryMessage(event())).toBe('applied');
    expect(await stockOf('candy-1')).toBe(8);
  });

  it('treats an unknown candy and a malformed payload as permanent, leaving no dedupe row', async () => {
    expect(isPermanentError(await handleInventoryMessage(event({ candyId: 'ghost' })).catch(e => e))).toBe(true);
    expect(isPermanentError(await handleInventoryMessage('{not json').catch(e => e))).toBe(true);
    expect(isPermanentError(await handleInventoryMessage(event({ onHand: -1 })).catch(e => e))).toBe(true);
    expect(await ProcessedEventModel.countDocuments()).toBe(0);
  });
});

describe('migrateDisplayStock', () => {
  it('renames quantity, keeps a newer event value, and is safe to re-run', async () => {
    await CandyModel.collection.insertMany([
      { appId: 'old', name: 'old', quantity: 6 },
      { appId: 'already', name: 'already', quantity: 6, displayStock: 2 },
    ]);

    expect(await migrateDisplayStock()).toEqual({ renamed: 1, dropped: 1 });
    expect(await migrateDisplayStock()).toEqual({ renamed: 0, dropped: 0 });

    expect(await stockOf('old')).toBe(6);
    expect(await stockOf('already')).toBe(2);
    expect(await CandyModel.collection.countDocuments({ quantity: { $exists: true } })).toBe(0);
  });
});

describe('handleUserMessage', () => {
  it('rejects a malformed user event as permanent', async () => {
    expect(isPermanentError(await handleUserMessage(JSON.stringify({ appId: 'not-a-uuid' })).catch(e => e))).toBe(true);
  });
});
