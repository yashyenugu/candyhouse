import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { handleInventoryMessage } from '@/consumers/message-handlers';
import { CandyController } from '@/controllers/candy.controller';
import { RequestWithUser } from '@/interfaces/auth.interface';
import CandyModel from '@/models/candy.model';
import ProcessedEventModel from '@/models/processed-event.model';
import { candyCacheKey } from '@/utils/candy-cache';
import { deleteCache } from '@/utils/redis';
import { fakeRedis } from './helpers/fake-redis';

jest.mock('ioredis', () => ({ __esModule: true, default: require('./helpers/fake-redis').FakeRedisClient }));
jest.mock('@/lib/kafka', () => ({ producer: { connect: jest.fn(), send: jest.fn() }, consumer: {} }));

const controller = new CandyController();
const vendor = new mongoose.Types.ObjectId();
let replset: MongoMemoryReplSet;
let id: string;

const read = async () => {
  const res = { send: jest.fn(), status: jest.fn().mockReturnThis() };
  const next = jest.fn();
  await controller.oneById({ params: { id } } as unknown as Request, res as unknown as Response, next as NextFunction);
  expect(next).not.toHaveBeenCalled();
  return res.send.mock.calls[0][0];
};
// Enough views for the candy to count as popular, so that the last read caches it for long.
const makeHot = async () => {
  for (let view = 0; view < 5; view++) {
    await read();
    await deleteCache(candyCacheKey(id));
  }
  await read();
};
const event = (version: number, onHand: number, eventId = `e${version}`) =>
  JSON.stringify({ candyId: 'candy-1', eventId, delta: -1, onHand, version, at: new Date().toISOString() });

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
  jest.restoreAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  fakeRedis.reset();
  await Promise.all([CandyModel.deleteMany({}), ProcessedEventModel.deleteMany({})]);
  const candy = await CandyModel.create({ name: 'gum', description: 'd', price: 2, appId: 'candy-1', vendor, photo: { url: 'u', publicId: 'p' } });
  id = String(candy._id);
  await handleInventoryMessage(event(1, 10));
});

describe('cache invalidation', () => {
  it('serves the new stock on the first read after an inventory event', async () => {
    await makeHot();
    expect(fakeRedis.ttlMs(candyCacheKey(id))).toBeGreaterThan(3000 * 1000);

    await handleInventoryMessage(event(2, 9));

    expect(fakeRedis.has(candyCacheKey(id))).toBe(false);
    expect(await read()).toMatchObject({ displayStock: 9 });
  });

  it('is not refilled with old data by a read that started before the event', async () => {
    const realFindOne = CandyModel.findOne.bind(CandyModel);
    let interrupted = false;
    jest.spyOn(CandyModel, 'findOne').mockImplementation(((filter: { _id?: string }, ...rest: unknown[]) => {
      if (filter._id && !interrupted) {
        interrupted = true;
        // Read the old document, then let the event land before the read returns.
        return realFindOne(filter).then(async old => {
          await handleInventoryMessage(event(2, 9));
          return old;
        }) as never;
      }
      return (realFindOne as (...args: unknown[]) => unknown)(filter, ...rest) as never;
    }) as never);

    await read();

    expect(fakeRedis.has(candyCacheKey(id))).toBe(false);
    expect(await read()).toMatchObject({ displayStock: 9 });
  });

  it('retries the event when the cache cannot be cleared, and the redelivery clears it', async () => {
    await read();
    fakeRedis.down = true;
    await expect(handleInventoryMessage(event(2, 9))).rejects.toThrow('redis is down');
    fakeRedis.down = false;

    expect(await handleInventoryMessage(event(2, 9))).toBe('duplicate');
    expect(await read()).toMatchObject({ displayStock: 9 });
  });

  it('clears the cache when a vendor edits the candy', async () => {
    await read();
    const res = { send: jest.fn() };
    await controller.update(
      { user: { _id: vendor }, params: { id }, body: { price: 5 } } as unknown as RequestWithUser,
      res as unknown as Response,
      jest.fn(),
    );

    expect(await read()).toMatchObject({ price: 5 });
  });

  it('still serves candies when Redis is down', async () => {
    fakeRedis.down = true;

    expect(await read()).toMatchObject({ displayStock: 10 });
  });
});
