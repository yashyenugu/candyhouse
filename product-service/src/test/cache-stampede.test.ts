import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import CandyModel from '@/models/candy.model';
import { loadCandy } from '@/utils/candy-cache';
import { getCache, setCache, withLock } from '@/utils/redis';
import { fakeRedis } from './helpers/fake-redis';

jest.mock('ioredis', () => ({ __esModule: true, default: require('./helpers/fake-redis').FakeRedisClient }));

let mongod: MongoMemoryServer;
let id: string;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const candy = await CandyModel.create({
    name: 'gum',
    description: 'd',
    price: 2,
    appId: 'c1',
    vendor: new mongoose.Types.ObjectId(),
    photo: { url: 'u', publicId: 'p' },
  });
  id = String(candy._id);
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  fakeRedis.reset();
});

describe('cache stampede protection', () => {
  it('reads the database once for 50 simultaneous misses', async () => {
    const findOne = jest.spyOn(CandyModel, 'findOne');

    const results = await Promise.all(Array.from({ length: 50 }, () => loadCandy(id)));

    expect(findOne).toHaveBeenCalledTimes(1);
    expect(results.every(r => (r as { appId: string }).appId === 'c1')).toBe(true);
  });

  it('lets other processes find the value instead of loading it again', async () => {
    // Callers that each take the lock themselves, as separate processes would.
    let loads = 0;
    const refill = () =>
      withLock('lock:k', 2000, async () => {
        const cached = await getCache('k');
        if (cached) return cached;
        loads++;
        await new Promise(resolve => setTimeout(resolve, 30));
        await setCache('k', { v: 1 }, 60);
        return { v: 1 };
      });

    await Promise.all([refill(), refill(), refill(), refill()]);

    expect(loads).toBe(1);
  });

  it('releases the lock when the load fails', async () => {
    await expect(withLock('lock:k', 2000, async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');

    expect(fakeRedis.has('lock:k')).toBe(false);
  });

  it('does not wait forever for a lock that is never released, and leaves it to its owner', async () => {
    await new (require('ioredis').default)().set('lock:k', 'someone-else', 'PX', 5000, 'NX');

    expect(await withLock('lock:k', 100, async () => 'ran')).toBe('ran');
    expect(fakeRedis.has('lock:k')).toBe(true);
  });

  it('returns null for a candy that does not exist', async () => {
    expect(await loadCandy(String(new mongoose.Types.ObjectId()))).toBeNull();
  });
});
