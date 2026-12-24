import { Response } from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { CandyController } from '@/controllers/candy.controller';
import { RequestWithUser } from '@/interfaces/auth.interface';
import { producer } from '@/lib/kafka';
import CandyModel from '@/models/candy.model';
import { UserModel } from '@/models/user.model';
import { republishCandies } from '@/scripts/republish-candies';
import { fakeRedis } from './helpers/fake-redis';

jest.mock('ioredis', () => ({ __esModule: true, default: require('./helpers/fake-redis').FakeRedisClient }));
jest.mock('@/lib/kafka', () => ({ producer: { connect: jest.fn(), send: jest.fn(), disconnect: jest.fn() }, consumer: {} }));

const send = producer.send as jest.Mock;
const controller = new CandyController();
const vendorId = new mongoose.Types.ObjectId();
let replset: MongoMemoryReplSet;
let id: string;

const published = () => send.mock.calls.map(([{ topic, messages }]) => ({ topic, key: messages[0].key, event: JSON.parse(messages[0].value) }));

const edit = async (body: Record<string, unknown>) => {
  const res = { send: jest.fn() };
  const next = jest.fn();
  const req = { user: { _id: vendorId, appId: 'vendor-1' }, params: { id }, body };
  await controller.update(req as unknown as RequestWithUser, res as unknown as Response, next);
  return { res, next };
};

beforeAll(async () => {
  replset = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replset.getUri());
  await CandyModel.init();
});
afterAll(async () => {
  await mongoose.disconnect();
  await replset.stop();
});
beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  send.mockReset();
  fakeRedis.reset();
  await Promise.all([CandyModel.deleteMany({}), UserModel.deleteMany({})]);
  await UserModel.create({ _id: vendorId, appId: 'vendor-1', email: 'v@example.com', name: 'v', role: 'vendor' });
  const candy = await CandyModel.create({
    name: 'gum',
    description: 'chewy',
    price: 2,
    appId: 'candy-1',
    vendor: vendorId,
    displayStock: 7,
    photo: { url: 'u', publicId: 'p' },
  });
  id = String(candy._id);
});

const listing = { appId: 'candy-1', name: 'gum', description: 'chewy', price: 2, photo: { url: 'u', publicId: 'p' }, vendor: 'vendor-1' };

describe('editing a candy', () => {
  it('announces the candy as it is after the edit, without its stock', async () => {
    const { res, next } = await edit({ price: 5 });

    expect(next).not.toHaveBeenCalled();
    expect(published()).toEqual([{ topic: 'candy', key: 'candy-1', event: { ...listing, price: 5 } }]);
    expect(res.send.mock.calls[0][0]).toMatchObject({ price: 5, photo: { url: 'u' } });
    expect(res.send.mock.calls[0][0].photo.publicId).toBeUndefined();
  });

  it('keeps the stored photo ID when the edit sends the same photo back without it', async () => {
    const { next } = await edit({ price: 5, photo: { url: 'u' } });

    expect(next).not.toHaveBeenCalled();
    expect((await CandyModel.findById(id).select('+photo.publicId'))?.photo).toMatchObject({ url: 'u', publicId: 'p' });
    expect(published()[0].event.photo).toEqual({ url: 'u', publicId: 'p' });
  });

  it('replaces both the photo and its ID when a new one is uploaded', async () => {
    await edit({ photo: { url: 'u2', publicId: 'p2' } });

    expect(published()[0].event.photo).toEqual({ url: 'u2', publicId: 'p2' });
  });

  it('fails when the edit cannot be announced, and sending it again announces it', async () => {
    send.mockRejectedValueOnce(new Error('kafka down'));
    const failed = await edit({ price: 5 });
    expect(failed.next).toHaveBeenCalledWith(expect.any(Error));
    expect(failed.res.send).not.toHaveBeenCalled();

    const retried = await edit({ price: 5 });

    expect(retried.next).not.toHaveBeenCalled();
    expect(published()[1].event.price).toBe(5);
  });

  it('announces nothing for another vendor', async () => {
    const next = jest.fn();
    const req = { user: { _id: new mongoose.Types.ObjectId(), appId: 'vendor-2' }, params: { id }, body: { price: 1 } };

    await controller.update(req as unknown as RequestWithUser, { send: jest.fn() } as unknown as Response, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
    expect(send).not.toHaveBeenCalled();
  });
});

describe('republishing the catalog', () => {
  it('announces every candy with its vendor, skipping unknown vendors', async () => {
    await CandyModel.create({
      name: 'orphan',
      description: 'd',
      price: 1,
      appId: 'candy-2',
      vendor: new mongoose.Types.ObjectId(),
      photo: { url: 'u' },
    });

    expect(await republishCandies()).toEqual({ published: 1, skipped: 1 });
    expect(published()).toEqual([{ topic: 'candy', key: 'candy-1', event: listing }]);
  });
});
